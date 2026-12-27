use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use zeroize::Zeroizing;

use super::{ENV_ASKPASS_MODE, ENV_ASKPASS_PIPE, ENV_ASKPASS_TOKEN};
use crate::core::error::{CoreError, CoreResult};
use crate::infra::security::{constant_time_eq, random_hex_token};

#[cfg(windows)]
const ASKPASS_PIPE_PREFIX: &str = r"\\.\pipe\coreterm_askpass_";
#[cfg(windows)]
// Restrict askpass pipe strictly to Owner (current user) only.
const ASKPASS_PIPE_SDDL: &str = "D:(A;;GA;;;OW)";

const MAX_TOKEN_BYTES: usize = 256;
const MAX_PROMPT_BYTES: usize = 8192;
const MAX_SECRET_BYTES: usize = 16384;

const STATUS_DENY_OR_CANCEL: u8 = 0;
const STATUS_OK: u8 = 1;

fn write_lp_bytes<W: Write>(writer: &mut W, data: &[u8]) -> io::Result<()> {
    let len = u32::try_from(data.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Payload exceeds u32 max"))?;
    writer.write_all(&len.to_le_bytes())?;
    if !data.is_empty() {
        writer.write_all(data)?;
    }
    writer.flush()
}

fn read_lp_bytes<R: Read>(reader: &mut R, max_len: usize) -> io::Result<Zeroizing<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    reader.read_exact(&mut len_buf)?;
    let len = u32::from_le_bytes(len_buf) as usize;
    if len > max_len {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Askpass frame exceeds limit ({len} > {max_len})"),
        ));
    }
    let mut payload = Zeroizing::new(vec![0u8; len]);
    if len > 0 {
        reader.read_exact(&mut payload)?;
    }
    Ok(payload)
}

pub fn is_valid_askpass_pipe_name(pipe_name: &str) -> bool {
    #[cfg(windows)]
    {
        crate::infra::os::win_pipe::is_valid_pipe_name(pipe_name, ASKPASS_PIPE_PREFIX)
    }
    #[cfg(not(windows))]
    {
        !pipe_name.trim().is_empty() && !pipe_name.contains('\0')
    }
}

fn build_ssh_env_vars(
    pipe_name: &str,
    token: &Zeroizing<String>,
) -> CoreResult<Vec<(String, Zeroizing<String>)>> {
    let exe = std::env::current_exe()
        .map_err(|e| CoreError::Pty(format!("Failed to resolve CoreTerm executable: {e}")))?;
    Ok(vec![
        (
            "SSH_ASKPASS".to_string(),
            Zeroizing::new(exe.to_string_lossy().into_owned()),
        ),
        (
            "SSH_ASKPASS_REQUIRE".to_string(),
            Zeroizing::new("force".to_string()),
        ),
        (
            "DISPLAY".to_string(),
            Zeroizing::new("coreterm:0".to_string()),
        ),
        (ENV_ASKPASS_MODE.to_string(), Zeroizing::new("1".to_string())),
        (
            ENV_ASKPASS_PIPE.to_string(),
            Zeroizing::new(pipe_name.to_string()),
        ),
        (ENV_ASKPASS_TOKEN.to_string(), token.clone()),
    ])
}

fn serve_single_stream<S, F>(stream: &mut S, expected_token: &str, handler: &mut F)
where
    S: Read + Write,
    F: FnMut(&str) -> Option<Zeroizing<String>>,
{
    let Ok(token_bytes) = read_lp_bytes(stream, MAX_TOKEN_BYTES) else {
        return;
    };
    let Ok(prompt_bytes) = read_lp_bytes(stream, MAX_PROMPT_BYTES) else {
        return;
    };

    if !constant_time_eq(&token_bytes, expected_token.as_bytes()) {
        let _ = stream.write_all(&[STATUS_DENY_OR_CANCEL]);
        let _ = stream.flush();
        return;
    }

    let prompt = String::from_utf8_lossy(&prompt_bytes).into_owned();
    match handler(&prompt) {
        Some(secret) => {
            if stream.write_all(&[STATUS_OK]).is_ok() {
                let _ = write_lp_bytes(stream, secret.as_bytes());
            }
        }
        None => {
            let _ = stream.write_all(&[STATUS_DENY_OR_CANCEL]);
            let _ = stream.flush();
        }
    }
}

fn exchange_client_stream<S>(
    stream: &mut S,
    token: &str,
    prompt: &str,
) -> io::Result<Option<Zeroizing<String>>>
where
    S: Read + Write,
{
    write_lp_bytes(stream, token.as_bytes())?;
    write_lp_bytes(stream, prompt.as_bytes())?;

    let mut status = [0u8; 1];
    stream.read_exact(&mut status)?;
    if status[0] != STATUS_OK {
        return Ok(None);
    }

    let mut secret_bytes = read_lp_bytes(stream, MAX_SECRET_BYTES)?;
    let raw = std::mem::take(&mut *secret_bytes);
    let secret_str = String::from_utf8(raw).map_err(|e| {
        let _zeroize_on_drop = Zeroizing::new(e.into_bytes());
        io::Error::new(io::ErrorKind::InvalidData, "Non-UTF-8 askpass secret")
    })?;
    Ok(Some(Zeroizing::new(secret_str)))
}

#[cfg(windows)]
mod platform {
    use super::*;
    use windows_sys::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE};
    use windows_sys::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent, INFINITE};

    use crate::infra::os::win_pipe::{
        create_named_pipe_with_sddl, open_client_pipe_with_retry, OverlappedPipe,
        PendingPipeConnect, PipeConnectWait,
    };
    use crate::infra::os::win_util::OwnedHandle;

    pub struct AskpassServerHandle {
        pipe_name: String,
        token: Zeroizing<String>,
        shutdown_flag: Arc<AtomicBool>,
        shutdown_event: Arc<OwnedHandle>,
    }

    impl AskpassServerHandle {
        pub fn pipe_name(&self) -> &str {
            &self.pipe_name
        }

        pub fn token(&self) -> &str {
            &self.token
        }

        pub fn ssh_env_vars(&self) -> CoreResult<Vec<(String, Zeroizing<String>)>> {
            build_ssh_env_vars(&self.pipe_name, &self.token)
        }

        pub fn shutdown(&self) {
            self.shutdown_flag.store(true, Ordering::SeqCst);
            unsafe {
                let _ = SetEvent(self.shutdown_event.0);
            }
        }
    }

    impl Drop for AskpassServerHandle {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    pub fn spawn_askpass_server<F>(mut handler: F) -> CoreResult<AskpassServerHandle>
    where
        F: FnMut(&str) -> Option<Zeroizing<String>> + Send + 'static,
    {
        let id = random_hex_token(12);
        let pipe_name = format!("{ASKPASS_PIPE_PREFIX}{id}");
        let token = Zeroizing::new(random_hex_token(32));

        let pipe_handle = create_named_pipe_with_sddl(
            &pipe_name,
            PIPE_ACCESS_DUPLEX,
            16384,
            ASKPASS_PIPE_SDDL,
        )
        .map_err(CoreError::Pty)?;
        let shutdown_ev_raw = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
        if shutdown_ev_raw.is_null() {
            return Err(CoreError::Pty(format!(
                "Failed to create askpass shutdown event: {}",
                io::Error::last_os_error()
            )));
        }
        let shutdown_event = Arc::new(OwnedHandle(shutdown_ev_raw));
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        let thread_shutdown_flag = Arc::clone(&shutdown_flag);
        let thread_shutdown_ev = Arc::clone(&shutdown_event);
        let thread_token = token.clone();

        std::thread::Builder::new()
            .name(format!("ssh-askpass-{}", &id[..8]))
            .spawn(move || {
                let pipe = OverlappedPipe::from_handle(pipe_handle);

                while !thread_shutdown_flag.load(Ordering::SeqCst) {
                    let connected = match PendingPipeConnect::begin(pipe.raw_handle()) {
                        Ok(None) => true,
                        Ok(Some(pending)) => matches!(
                            pending.wait(Some(thread_shutdown_ev.0), INFINITE),
                            Ok(PipeConnectWait::Connected)
                        ),
                        Err(_) => false,
                    };

                    if !connected || thread_shutdown_flag.load(Ordering::SeqCst) {
                        pipe.disconnect();
                        break;
                    }

                    let mut stream = &pipe;
                    serve_single_stream(&mut stream, &thread_token, &mut handler);
                    // Wait for the client to drain the reply before DisconnectNamedPipe discards unread bytes.
                    pipe.flush_buffers();
                    pipe.disconnect();
                }
            })
            .map_err(|e| CoreError::Pty(format!("Failed to spawn askpass server thread: {e}")))?;

        Ok(AskpassServerHandle {
            pipe_name,
            token,
            shutdown_flag,
            shutdown_event,
        })
    }

    pub fn request_askpass_secret(
        pipe_name: &str,
        token: &str,
        prompt: &str,
    ) -> Result<Option<Zeroizing<String>>, String> {
        if !is_valid_askpass_pipe_name(pipe_name) {
            return Err("Invalid askpass pipe name".to_string());
        }
        let mut file =
            open_client_pipe_with_retry(pipe_name, GENERIC_READ | GENERIC_WRITE, 10, 20)?;
        exchange_client_stream(&mut file, token, prompt)
            .map_err(|e| format!("Askpass IPC error: {e}"))
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;

    pub struct AskpassServerHandle {
        socket_path: PathBuf,
        token: Zeroizing<String>,
        shutdown_flag: Arc<AtomicBool>,
    }

    impl AskpassServerHandle {
        pub fn pipe_name(&self) -> &str {
            self.socket_path.to_str().unwrap_or("")
        }

        pub fn token(&self) -> &str {
            &self.token
        }

        pub fn ssh_env_vars(&self) -> CoreResult<Vec<(String, Zeroizing<String>)>> {
            build_ssh_env_vars(&self.socket_path.to_string_lossy(), &self.token)
        }

        pub fn shutdown(&self) {
            self.shutdown_flag.store(true, Ordering::SeqCst);
            let _ = UnixStream::connect(&self.socket_path);
            let _ = std::fs::remove_file(&self.socket_path);
        }
    }

    impl Drop for AskpassServerHandle {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    pub fn spawn_askpass_server<F>(mut handler: F) -> CoreResult<AskpassServerHandle>
    where
        F: FnMut(&str) -> Option<Zeroizing<String>> + Send + 'static,
    {
        let id = random_hex_token(12);
        let socket_path = std::env::temp_dir().join(format!("coreterm_askpass_{id}.sock"));
        let _ = std::fs::remove_file(&socket_path);
        let listener = UnixListener::bind(&socket_path)
            .map_err(|e| CoreError::Pty(format!("Failed to bind askpass socket: {e}")))?;
        let _ = std::fs::set_permissions(&socket_path, std::fs::Permissions::from_mode(0o600));

        let token = Zeroizing::new(random_hex_token(32));
        let shutdown_flag = Arc::new(AtomicBool::new(false));
        let thread_shutdown = Arc::clone(&shutdown_flag);
        let thread_token = token.clone();
        let thread_path = socket_path.clone();

        std::thread::Builder::new()
            .name(format!("ssh-askpass-{}", &id[..8]))
            .spawn(move || {
                for incoming in listener.incoming() {
                    if thread_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Ok(mut stream) = incoming {
                        serve_single_stream(&mut stream, &thread_token, &mut handler);
                    }
                }
                let _ = std::fs::remove_file(&thread_path);
            })
            .map_err(|e| CoreError::Pty(format!("Failed to spawn askpass server thread: {e}")))?;

        Ok(AskpassServerHandle {
            socket_path,
            token,
            shutdown_flag,
        })
    }

    pub fn request_askpass_secret(
        pipe_name: &str,
        token: &str,
        prompt: &str,
    ) -> Result<Option<Zeroizing<String>>, String> {
        if !is_valid_askpass_pipe_name(pipe_name) {
            return Err("Invalid askpass socket path".to_string());
        }
        let mut stream = UnixStream::connect(pipe_name)
            .map_err(|e| format!("Failed to connect to askpass socket: {e}"))?;
        exchange_client_stream(&mut stream, token, prompt)
            .map_err(|e| format!("Askpass IPC error: {e}"))
    }
}

pub use platform::{request_askpass_secret, spawn_askpass_server, AskpassServerHandle};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty::askpass::{extract_helper_prompt_from_args, ASKPASS_FLAG};

    #[test]
    fn askpass_channel_authenticates_token_and_roundtrips_secret() {
        let server = spawn_askpass_server(|prompt| {
            prompt
                .contains("password:")
                .then(|| Zeroizing::new("vault-pw-123".to_string()))
        })
        .expect("start askpass server");

        let pipe = server.pipe_name().to_string();
        let token = server.token().to_string();

        let bad_res = request_askpass_secret(&pipe, "wrong-token", "user@host's password:")
            .expect("ipc completes");
        assert!(bad_res.is_none());

        let ok_res = request_askpass_secret(&pipe, &token, "user@host's password:")
            .expect("ipc completes");
        assert_eq!(ok_res.as_deref().map(String::as_str), Some("vault-pw-123"));

        let cancel_res =
            request_askpass_secret(&pipe, &token, "Verification code:").expect("ipc completes");
        assert!(cancel_res.is_none());

        server.shutdown();
    }

    #[test]
    fn validates_askpass_pipe_names_and_helper_args() {
        #[cfg(windows)]
        {
            assert!(is_valid_askpass_pipe_name(
                r"\\.\pipe\coreterm_askpass_abcdef012345"
            ));
            assert!(!is_valid_askpass_pipe_name(
                r"\\evil\pipe\coreterm_askpass_abcdef"
            ));
            assert!(!is_valid_askpass_pipe_name(r"\\.\pipe\coreterm_other"));
            assert!(!is_valid_askpass_pipe_name(
                r"\\.\pipe\coreterm_askpass_../evil"
            ));
        }

        assert_eq!(
            extract_helper_prompt_from_args(&[
                ASKPASS_FLAG.to_string(),
                "user@host's password: ".to_string()
            ]),
            "user@host's password: "
        );
        assert_eq!(
            extract_helper_prompt_from_args(&["Enter passphrase for key: ".to_string()]),
            "Enter passphrase for key: "
        );
    }
}
