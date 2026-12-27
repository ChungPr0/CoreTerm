use std::time::Duration;

use russh::client;
use russh::ChannelMsg;
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::core::error::{CoreError, CoreResult};

use super::auth::RusshClientHandler;
use super::error_map::map_russh_error;
use super::sudo::{build_sudo_exec_cmd, resolve_sudo_credential, SudoSessionContext, SUDO_PROMPT_MARKER};

pub const SFTP_SERVER_CANDIDATES: &str = concat!(
    "/usr/lib/openssh/sftp-server ",
    "/usr/libexec/openssh/sftp-server ",
    "/usr/lib/ssh/sftp-server ",
    "/usr/libexec/sftp-server ",
    "/usr/sbin/sftp-server ",
    "/usr/local/libexec/sftp-server"
);

pub struct ChannelExecResult {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub exit_code: Option<u32>,
    pub truncated: bool,
}

impl ChannelExecResult {
    fn ingest_msg(
        &mut self,
        msg: Option<ChannelMsg>,
        eof_seen: &mut bool,
        max_stdout_bytes: usize,
        max_stderr_bytes: usize,
    ) -> bool {
        match msg {
            Some(ChannelMsg::Data { data }) => {
                if push_capped(&mut self.stdout, &data, max_stdout_bytes) {
                    self.truncated = true;
                }
                true
            }
            Some(ChannelMsg::ExtendedData { data, .. }) => {
                if push_capped(&mut self.stderr, &data, max_stderr_bytes) {
                    self.truncated = true;
                }
                true
            }
            Some(ChannelMsg::ExitStatus { exit_status }) => {
                self.exit_code = Some(exit_status);
                !*eof_seen
            }
            // OpenSSH sends SSH_MSG_CHANNEL_EOF before exit-status; wait for ExitStatus or Close.
            Some(ChannelMsg::Eof) => {
                *eof_seen = true;
                self.exit_code.is_none()
            }
            Some(ChannelMsg::Close) | None => false,
            _ => true,
        }
    }
}

pub struct ChannelExecSpec<'a> {
    pub command: &'a str,
    pub password: Option<&'a str>,
    pub stdin_payload: Option<&'a [u8]>,
    pub timeout_sec: u64,
    pub max_stdout_bytes: usize,
    pub max_stderr_bytes: usize,
    pub exec_err_prefix: &'a str,
    pub timeout_err: &'a str,
}

pub fn push_capped(buf: &mut Vec<u8>, data: &[u8], limit: usize) -> bool {
    let overflow = buf.len().saturating_add(data.len()) > limit;
    if buf.len() < limit {
        let take = (limit - buf.len()).min(data.len());
        buf.extend_from_slice(&data[..take]);
    }
    overflow
}

pub fn posix_single_quote(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push('\'');
    for ch in raw.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

pub async fn open_ssh_channel(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    cancel_token: &CancellationToken,
) -> CoreResult<russh::Channel<client::Msg>> {
    let guard = handle.lock().await;
    let Some(ref session) = *guard else {
        return Err(CoreError::Sftp("SFTP session is disconnected".to_string()));
    };
    tokio::select! {
        _ = cancel_token.cancelled() => Err(CoreError::Sftp("Connection cancelled".to_string())),
        res = session.channel_open_session() => {
            res.map_err(|e| map_russh_error("Failed to open SSH channel", e))
        }
    }
}

pub async fn run_channel_exec(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    cancel_token: &CancellationToken,
    spec: ChannelExecSpec<'_>,
) -> CoreResult<ChannelExecResult> {
    let mut channel = open_ssh_channel(handle, cancel_token).await?;
    channel
        .exec(true, spec.command)
        .await
        .map_err(|e| map_russh_error(spec.exec_err_prefix, e))?;

    if let Some(pw) = spec.password {
        let mut line = Zeroizing::new(format!("{pw}\n"));
        channel
            .data(line.as_bytes())
            .await
            .map_err(|e| map_russh_error("Failed to send sudo password", e))?;
        line.clear();
    }

    if let Some(payload) = spec.stdin_payload {
        for chunk in payload.chunks(16384) {
            channel
                .data(chunk)
                .await
                .map_err(|e| map_russh_error("Failed to stream stdin payload", e))?;
        }
    }

    let _ = channel.eof().await;

    let mut out = ChannelExecResult {
        stdout: Vec::new(),
        stderr: Vec::new(),
        exit_code: None,
        truncated: false,
    };
    let mut eof_seen = false;

    let collect_res = tokio::time::timeout(Duration::from_secs(spec.timeout_sec), async {
        loop {
            tokio::select! {
                _ = cancel_token.cancelled() => {
                    return Err(CoreError::Sftp("Connection cancelled".to_string()));
                }
                msg = channel.wait() => {
                    if !out.ingest_msg(
                        msg,
                        &mut eof_seen,
                        spec.max_stdout_bytes,
                        spec.max_stderr_bytes,
                    ) {
                        break;
                    }
                }
            }
        }
        Ok(())
    })
    .await;

    let _ = channel.close().await;
    match collect_res {
        Ok(Ok(())) => Ok(out),
        Ok(Err(e)) => Err(e),
        Err(_) => Err(CoreError::Sftp(spec.timeout_err.to_string())),
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct SshExecOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
    pub duration_ms: u64,
}

pub async fn exec_ssh_command(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    sudo_ctx: &SudoSessionContext,
    command: &str,
    cwd: Option<&str>,
    use_sudo: bool,
    timeout_sec: u64,
    max_output_bytes: usize,
) -> CoreResult<SshExecOutput> {
    let started = std::time::Instant::now();
    let clamped_timeout = timeout_sec.clamp(1, 300);
    let effective_cmd = match cwd.map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) => format!("cd {} && {}", posix_single_quote(dir), command),
        None => command.to_string(),
    };

    let sudo_password = if use_sudo {
        resolve_sudo_credential(handle, sudo_ctx).await?
    } else {
        None
    };

    let wire_cmd = if use_sudo {
        build_sudo_exec_cmd(sudo_password.is_some(), &effective_cmd)
    } else {
        effective_cmd
    };

    let timeout_msg = format!("SSH command timed out after {clamped_timeout}s");
    let res = run_channel_exec(
        handle,
        &sudo_ctx.cancel_token,
        ChannelExecSpec {
            command: &wire_cmd,
            password: sudo_password.as_deref().map(String::as_str),
            stdin_payload: None,
            timeout_sec: clamped_timeout,
            max_stdout_bytes: max_output_bytes,
            max_stderr_bytes: max_output_bytes,
            exec_err_prefix: "Failed to execute remote SSH command",
            timeout_err: &timeout_msg,
        },
    )
    .await?;

    let stdout = String::from_utf8_lossy(&res.stdout).into_owned();
    let mut stderr = String::from_utf8_lossy(&res.stderr).into_owned();
    if use_sudo {
        stderr = stderr.replace(SUDO_PROMPT_MARKER, "").trim_start().to_string();
    }

    Ok(SshExecOutput {
        exit_code: res.exit_code.map(|c| c as i32).unwrap_or(-1),
        stdout,
        stderr,
        truncated: res.truncated,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_single_quote_escapes_embedded_quotes_safely() {
        assert_eq!(
            posix_single_quote("/etc/nginx/nginx.conf"),
            "'/etc/nginx/nginx.conf'"
        );
        assert_eq!(
            posix_single_quote("/tmp/it's a $(cmd)"),
            "'/tmp/it'\\''s a $(cmd)'"
        );
    }

    #[test]
    fn push_capped_enforces_strict_upper_bound() {
        let mut buf = Vec::new();
        assert!(!push_capped(&mut buf, b"hello", 8));
        assert!(push_capped(&mut buf, b" world!", 8));
        assert!(push_capped(&mut buf, b"ignored", 8));
        assert_eq!(buf, b"hello wo");
    }

    #[test]
    fn captures_exit_status_sent_after_eof_or_before_eof() {
        let run = |msgs: Vec<Option<ChannelMsg>>| {
            let mut res = ChannelExecResult {
                stdout: Vec::new(),
                stderr: Vec::new(),
                exit_code: None,
                truncated: false,
            };
            let mut eof_seen = false;
            let mut consumed = 0;
            for m in msgs {
                consumed += 1;
                if !res.ingest_msg(m, &mut eof_seen, 64, 64) {
                    break;
                }
            }
            (res, consumed)
        };

        let (openssh_order, consumed_a) = run(vec![
            Some(ChannelMsg::Data {
                data: b"ok\n".as_slice().into(),
            }),
            Some(ChannelMsg::Eof),
            Some(ChannelMsg::ExitStatus { exit_status: 0 }),
            Some(ChannelMsg::Close),
        ]);
        assert_eq!(openssh_order.stdout, b"ok\n");
        assert_eq!(openssh_order.exit_code, Some(0));
        assert_eq!(consumed_a, 3);

        let (status_first, consumed_b) = run(vec![
            Some(ChannelMsg::ExitStatus { exit_status: 7 }),
            Some(ChannelMsg::Data {
                data: b"tail".as_slice().into(),
            }),
            Some(ChannelMsg::Eof),
            Some(ChannelMsg::Close),
        ]);
        assert_eq!(status_first.stdout, b"tail");
        assert_eq!(status_first.exit_code, Some(7));
        assert_eq!(consumed_b, 3);

        let (no_status, _) = run(vec![Some(ChannelMsg::Eof), Some(ChannelMsg::Close)]);
        assert_eq!(no_status.exit_code, None);
    }
}
