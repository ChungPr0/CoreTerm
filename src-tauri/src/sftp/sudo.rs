use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::ChannelMsg;
use russh_sftp::client::SftpSession;
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, Mutex as AsyncMutex};
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::core::defaults::SFTP_IO_TIMEOUT_SECS;
use crate::core::error::{CoreError, CoreResult};
use crate::infra::security::{TabSecretKind, TabSecretStore};
use crate::ipc::dto::SftpAuthPromptEventDto;
use crate::ipc::events::EVENT_SFTP_AUTH_PROMPT;

use super::auth::{PendingPromptSlots, PendingSecretChallenge, RusshClientHandler};
use super::error_map::map_russh_error;

const SUDO_PROMPT_MARKER: &str = "__CT_SUDO_PW__";
const SUDO_OK_MARKER: &str = "__CT_SUDO_OK__";
const NO_SFTP_SERVER_MARKER: &str = "__CT_NO_SFTP_SERVER__";
const SUDO_VERIFY_TIMEOUT_SECS: u64 = 15;
const SUDO_FILE_IO_TIMEOUT_SECS: u64 = 30;
const SUDO_MAX_STDERR_BYTES: usize = 64 * 1024;
const SUDO_MAX_PROBE_STDOUT_BYTES: usize = 64 * 1024;

fn push_capped(buf: &mut Vec<u8>, data: &[u8], limit: usize) {
    if buf.len() < limit {
        let take = (limit - buf.len()).min(data.len());
        buf.extend_from_slice(&data[..take]);
    }
}

const SFTP_SERVER_LAUNCH_SH: &str = concat!(
    "for p in ",
    "/usr/lib/openssh/sftp-server ",
    "/usr/libexec/openssh/sftp-server ",
    "/usr/lib/ssh/sftp-server ",
    "/usr/libexec/sftp-server ",
    "/usr/sbin/sftp-server ",
    "/usr/local/libexec/sftp-server; ",
    "do [ -x \"$p\" ] && exec \"$p\"; done; ",
    "command -v sftp-server >/dev/null 2>&1 && exec sftp-server; ",
    "echo __CT_NO_SFTP_SERVER__ >&2; exit 127"
);

#[derive(Clone)]
pub enum SudoBackendState {
    Sftp(Arc<SftpSession>),
    ShellOnly,
}

#[derive(Clone)]
pub struct SudoSessionContext {
    pub tab_id: String,
    pub host_id: String,
    pub host_label: String,
    pub username: String,
    pub saved_ssh_password: Option<Zeroizing<String>>,
    pub tab_secrets: TabSecretStore,
    pub prompts: PendingPromptSlots,
    pub app: AppHandle,
    pub cancel_token: CancellationToken,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SudoAuthOutcome {
    Authenticated,
    PasswordRequired,
    WrongPassword,
    NotAllowed(String),
    Failed(String),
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

fn build_sudo_exec_cmd(use_password: bool, inner_sh_script: &str) -> String {
    let quoted = posix_single_quote(inner_sh_script);
    if use_password {
        format!("sudo -S -k -p '{SUDO_PROMPT_MARKER}' sh -c {quoted}")
    } else {
        format!("sudo -n sh -c {quoted}")
    }
}

fn classify_sudo_stderr(stderr: &str, exit_code: Option<u32>, had_password: bool) -> SudoAuthOutcome {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("command not found") && lower.contains("sudo") {
        return SudoAuthOutcome::NotAllowed("Sudo is not installed on the remote host".to_string());
    }
    if lower.contains("not in the sudoers") || lower.contains("may not run sudo") {
        return SudoAuthOutcome::NotAllowed(
            "User is not allowed to run sudo on this host".to_string(),
        );
    }
    if lower.contains("requiretty") {
        return SudoAuthOutcome::NotAllowed(
            "Remote sudo requires a TTY (Defaults requiretty)".to_string(),
        );
    }
    if lower.contains("a password is required")
        || lower.contains("password is required")
        || lower.contains("interactive authentication is required")
        || lower.contains("authentication is required")
        || lower.contains("no askpass program specified")
    {
        return SudoAuthOutcome::PasswordRequired;
    }
    if lower.contains("incorrect password")
        || lower.contains("sorry, try again")
        || lower.contains("authentication failure")
        || lower.contains("authentication failed")
        || lower.contains("incorrect authentication")
        || (had_password && stderr.contains(SUDO_PROMPT_MARKER))
    {
        return SudoAuthOutcome::WrongPassword;
    }
    if exit_code == Some(0) {
        return SudoAuthOutcome::Authenticated;
    }
    let clean = stderr
        .replace(SUDO_PROMPT_MARKER, "")
        .trim()
        .to_string();
    if clean.is_empty() {
        SudoAuthOutcome::Failed("Sudo authentication failed".to_string())
    } else {
        SudoAuthOutcome::Failed(format!("Sudo failed: {clean}"))
    }
}

async fn run_sudo_probe(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    password: Option<&str>,
    cancel_token: &CancellationToken,
) -> CoreResult<SudoAuthOutcome> {
    let mut channel = open_ssh_channel(handle, cancel_token).await?;
    let cmd = build_sudo_exec_cmd(password.is_some(), &format!("printf '{SUDO_OK_MARKER}'"));
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| map_russh_error("Failed to execute sudo probe", e))?;

    if let Some(pw) = password {
        let mut line = Zeroizing::new(format!("{pw}\n"));
        let _ = channel.data(line.as_bytes()).await;
        line.clear();
        let _ = channel.eof().await;
    }

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code = None;

    let read_res = tokio::time::timeout(Duration::from_secs(SUDO_VERIFY_TIMEOUT_SECS), async {
        loop {
            tokio::select! {
                _ = cancel_token.cancelled() => {
                    return Err(CoreError::Sftp("Connection cancelled".to_string()));
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            push_capped(&mut stdout, &data, SUDO_MAX_PROBE_STDOUT_BYTES);
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            push_capped(&mut stderr, &data, SUDO_MAX_STDERR_BYTES);
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => exit_code = Some(exit_status),
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
            }
        }
        Ok(())
    })
    .await;

    let _ = channel.close().await;
    match read_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            return Err(CoreError::Sftp(
                "Timed out while verifying sudo access".to_string(),
            ));
        }
    }

    if String::from_utf8_lossy(&stdout).contains(SUDO_OK_MARKER) {
        return Ok(SudoAuthOutcome::Authenticated);
    }
    let err_text = String::from_utf8_lossy(&stderr);
    Ok(classify_sudo_stderr(&err_text, exit_code, password.is_some()))
}

async fn open_ssh_channel(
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
            res.map_err(|e| map_russh_error("Failed to open SSH channel for sudo", e))
        }
    }
}

async fn request_sudo_password_from_user(
    ctx: &SudoSessionContext,
    attempt: u8,
) -> CoreResult<Option<Zeroizing<String>>> {
    let (tx, rx) = oneshot::channel();
    {
        let mut slot = ctx
            .prompts
            .secret
            .lock()
            .map_err(|_| CoreError::Internal("Sudo password prompt lock poisoned".to_string()))?;
        *slot = Some(PendingSecretChallenge {
            prompt_type: "SUDO_PASSWORD".to_string(),
            tx,
        });
    }

    let prompt_text = format!("[sudo] password for {}@{}:", ctx.username, ctx.host_label);
    let _ = ctx.app.emit(
        EVENT_SFTP_AUTH_PROMPT,
        SftpAuthPromptEventDto {
            tab_id: ctx.tab_id.clone(),
            host_id: ctx.host_id.clone(),
            prompt_type: "SUDO_PASSWORD".to_string(),
            prompt_text,
            attempt,
        },
    );

    tokio::select! {
        _ = ctx.cancel_token.cancelled() => Err(CoreError::Sftp("Connection cancelled".to_string())),
        ans = rx => Ok(ans.unwrap_or(None).map(|(pw, _, _)| pw)),
    }
}

/// Resolves valid sudo credentials (NOPASSWD -> cached RAM sudo pw -> SSH pw -> interactive prompt).
/// Returns `Ok(None)` for NOPASSWD or `Ok(Some(password))` when a verified password is needed.
pub async fn resolve_sudo_credential(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
) -> CoreResult<Option<Zeroizing<String>>> {
    match run_sudo_probe(handle, None, &ctx.cancel_token).await? {
        SudoAuthOutcome::Authenticated => return Ok(None),
        SudoAuthOutcome::PasswordRequired => {}
        SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
            return Err(CoreError::Sftp(msg));
        }
        SudoAuthOutcome::WrongPassword => {}
    }

    let mut tried: Vec<Zeroizing<String>> = Vec::new();
    let mut auto_failed = false;

    if let Some(cached) = ctx.tab_secrets.get_sudo_password(&ctx.host_id) {
        match run_sudo_probe(handle, Some(cached.as_str()), &ctx.cancel_token).await? {
            SudoAuthOutcome::Authenticated => return Ok(Some(cached)),
            SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
                ctx.tab_secrets.remove_sudo_password(&ctx.host_id);
                return Err(CoreError::Sftp(msg));
            }
            SudoAuthOutcome::WrongPassword | SudoAuthOutcome::PasswordRequired => {
                ctx.tab_secrets.remove_sudo_password(&ctx.host_id);
                tried.push(cached);
                auto_failed = true;
            }
        }
    }

    let ssh_pw = ctx
        .tab_secrets
        .get(&ctx.tab_id, &ctx.host_id, TabSecretKind::Password)
        .or_else(|| ctx.saved_ssh_password.clone());
    if let Some(pw) = ssh_pw {
        let already_tried = tried.iter().any(|t| t.as_str() == pw.as_str());
        if !already_tried {
            match run_sudo_probe(handle, Some(pw.as_str()), &ctx.cancel_token).await? {
                SudoAuthOutcome::Authenticated => {
                    ctx.tab_secrets.set_sudo_password(&ctx.host_id, pw.clone());
                    return Ok(Some(pw));
                }
                SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
                    return Err(CoreError::Sftp(msg));
                }
                SudoAuthOutcome::WrongPassword | SudoAuthOutcome::PasswordRequired => {
                    tried.push(pw);
                    auto_failed = true;
                }
            }
        }
    }

    for retry in 1..=3u8 {
        let attempt = if auto_failed {
            retry.saturating_add(1)
        } else {
            retry
        };
        let Some(pw) = request_sudo_password_from_user(ctx, attempt).await? else {
            return Err(CoreError::Sftp("Sudo authentication cancelled".to_string()));
        };
        match run_sudo_probe(handle, Some(pw.as_str()), &ctx.cancel_token).await? {
            SudoAuthOutcome::Authenticated => {
                ctx.tab_secrets.set_sudo_password(&ctx.host_id, pw.clone());
                return Ok(Some(pw));
            }
            SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
                return Err(CoreError::Sftp(msg));
            }
            SudoAuthOutcome::WrongPassword | SudoAuthOutcome::PasswordRequired => {
                auto_failed = true;
            }
        }
    }

    Err(CoreError::Sftp(
        "Invalid sudo password after 3 attempts".to_string(),
    ))
}

async fn probe_sftp_server_available(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    password: Option<&str>,
    cancel_token: &CancellationToken,
) -> CoreResult<bool> {
    let mut channel = open_ssh_channel(handle, cancel_token).await?;
    let probe_script = concat!(
        "for p in ",
        "/usr/lib/openssh/sftp-server ",
        "/usr/libexec/openssh/sftp-server ",
        "/usr/lib/ssh/sftp-server ",
        "/usr/libexec/sftp-server ",
        "/usr/sbin/sftp-server ",
        "/usr/local/libexec/sftp-server; ",
        "do [ -x \"$p\" ] && printf '__CT_HAS_SFTP__' && exit 0; done; ",
        "command -v sftp-server >/dev/null 2>&1 && printf '__CT_HAS_SFTP__' && exit 0; ",
        "echo __CT_NO_SFTP_SERVER__ >&2; exit 127"
    );
    let cmd = build_sudo_exec_cmd(password.is_some(), probe_script);
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| map_russh_error("Failed to check remote sftp-server", e))?;

    if let Some(pw) = password {
        let mut line = Zeroizing::new(format!("{pw}\n"));
        let _ = channel.data(line.as_bytes()).await;
        line.clear();
        let _ = channel.eof().await;
    }

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(SUDO_VERIFY_TIMEOUT_SECS), async {
        loop {
            tokio::select! {
                _ = cancel_token.cancelled() => break,
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            push_capped(&mut stdout, &data, SUDO_MAX_PROBE_STDOUT_BYTES);
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            push_capped(&mut stderr, &data, SUDO_MAX_STDERR_BYTES);
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
            }
        }
    })
    .await;
    let _ = channel.close().await;

    if String::from_utf8_lossy(&stdout).contains("__CT_HAS_SFTP__") {
        return Ok(true);
    }
    if String::from_utf8_lossy(&stderr).contains(NO_SFTP_SERVER_MARKER) {
        return Ok(false);
    }
    Ok(false)
}

/// Starts a secondary `sftp-server` channel under `sudo`, or falls back to `ShellOnly` if no binary exists.
pub async fn spawn_sudo_backend(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
) -> CoreResult<SudoBackendState> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let has_sftp_server =
        probe_sftp_server_available(handle, cred.as_deref().map(String::as_str), &ctx.cancel_token)
            .await?;
    if !has_sftp_server {
        return Ok(SudoBackendState::ShellOnly);
    }

    let channel = open_ssh_channel(handle, &ctx.cancel_token).await?;
    let cmd = build_sudo_exec_cmd(cred.is_some(), SFTP_SERVER_LAUNCH_SH);
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| map_russh_error("Failed to launch sudo sftp-server", e))?;

    if let Some(ref pw) = cred {
        let mut line = Zeroizing::new(format!("{}\n", pw.as_str()));
        channel
            .data(line.as_bytes())
            .await
            .map_err(|e| map_russh_error("Failed to send sudo password", e))?;
        line.clear();
    }

    let sftp = tokio::select! {
        _ = ctx.cancel_token.cancelled() => {
            return Err(CoreError::Sftp("Connection cancelled".to_string()));
        }
        res = tokio::time::timeout(
            Duration::from_secs(SUDO_VERIFY_TIMEOUT_SECS),
            SftpSession::new(channel.into_stream()),
        ) => {
            match res {
                Ok(Ok(sess)) => sess,
                Ok(Err(e)) => {
                    return Err(CoreError::Sftp(format!(
                        "Failed to initialize sudo SFTP subsystem: {e}"
                    )));
                }
                Err(_) => {
                    return Err(CoreError::Sftp(
                        "Timed out waiting for sudo sftp-server".to_string(),
                    ));
                }
            }
        }
    };
    sftp.set_timeout(SFTP_IO_TIMEOUT_SECS);
    Ok(SudoBackendState::Sftp(Arc::new(sftp)))
}

/// Shell fallback for reading small editable text files when remote host only has `internal-sftp`.
pub async fn sudo_shell_read_file(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
    path: &str,
    max_bytes: u64,
) -> CoreResult<Vec<u8>> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let mut channel = open_ssh_channel(handle, &ctx.cancel_token).await?;
    let quoted_path = posix_single_quote(path);
    let inner = format!(
        "if [ -d {p} ]; then echo '__CT_IS_DIR__' >&2; exit 21; fi; \
         if [ -L {p} ] || [ ! -f {p} ]; then echo '__CT_NOT_REGULAR__' >&2; exit 22; fi; \
         cat -- {p}",
        p = quoted_path
    );
    let cmd = build_sudo_exec_cmd(cred.is_some(), &inner);
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| map_russh_error("Failed to read file via sudo", e))?;

    if let Some(ref pw) = cred {
        let mut line = Zeroizing::new(format!("{}\n", pw.as_str()));
        let _ = channel.data(line.as_bytes()).await;
        line.clear();
        let _ = channel.eof().await;
    }

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code = None;
    let limit = (max_bytes as usize).saturating_add(1);

    let read_res = tokio::time::timeout(Duration::from_secs(SUDO_FILE_IO_TIMEOUT_SECS), async {
        loop {
            tokio::select! {
                _ = ctx.cancel_token.cancelled() => {
                    return Err(CoreError::Sftp("Connection cancelled".to_string()));
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            push_capped(&mut stdout, &data, limit);
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            push_capped(&mut stderr, &data, SUDO_MAX_STDERR_BYTES);
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => exit_code = Some(exit_status),
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
            }
        }
        Ok(())
    })
    .await;

    let _ = channel.close().await;
    match read_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e),
        Err(_) => return Err(CoreError::Sftp("Timed out reading file via sudo".to_string())),
    }

    let err_str = String::from_utf8_lossy(&stderr);
    if err_str.contains("__CT_IS_DIR__") {
        return Err(CoreError::Validation("Cannot edit a directory".to_string()));
    }
    if err_str.contains("__CT_NOT_REGULAR__") {
        return Err(CoreError::Validation(
            "Only regular files can be opened in the text editor".to_string(),
        ));
    }
    if exit_code.unwrap_or(0) != 0 {
        let clean = err_str.replace(SUDO_PROMPT_MARKER, "").trim().to_string();
        return Err(CoreError::Sftp(if clean.is_empty() {
            "Failed to read remote file via sudo".to_string()
        } else {
            format!("Failed to read remote file via sudo: {clean}")
        }));
    }
    Ok(stdout)
}

/// Shell fallback for writing small editable text files when remote host only has `internal-sftp`.
pub async fn sudo_shell_write_file(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
    path: &str,
    content: &[u8],
) -> CoreResult<()> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let mut channel = open_ssh_channel(handle, &ctx.cancel_token).await?;
    let quoted_path = posix_single_quote(path);
    let inner = format!(
        "if [ -d {p} ]; then echo '__CT_IS_DIR__' >&2; exit 21; fi; \
         if [ -L {p} ] || ( [ -e {p} ] && [ ! -f {p} ] ); then echo '__CT_NOT_REGULAR__' >&2; exit 22; fi; \
         umask 077; cat > {p}",
        p = quoted_path
    );
    let cmd = build_sudo_exec_cmd(cred.is_some(), &inner);
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| map_russh_error("Failed to write file via sudo", e))?;

    if let Some(ref pw) = cred {
        let mut line = Zeroizing::new(format!("{}\n", pw.as_str()));
        channel
            .data(line.as_bytes())
            .await
            .map_err(|e| map_russh_error("Failed to send sudo password", e))?;
        line.clear();
    }

    for chunk in content.chunks(16384) {
        channel
            .data(chunk)
            .await
            .map_err(|e| map_russh_error("Failed to stream file content via sudo", e))?;
    }
    let _ = channel.eof().await;

    let mut stderr = Vec::new();
    let mut exit_code = None;
    let res = tokio::time::timeout(Duration::from_secs(SUDO_FILE_IO_TIMEOUT_SECS), async {
        loop {
            tokio::select! {
                _ = ctx.cancel_token.cancelled() => {
                    return Err(CoreError::Sftp("Connection cancelled".to_string()));
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            push_capped(&mut stderr, &data, SUDO_MAX_STDERR_BYTES);
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => exit_code = Some(exit_status),
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
            }
        }
        Ok(())
    })
    .await;

    let _ = channel.close().await;
    match res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e),
        Err(_) => return Err(CoreError::Sftp("Timed out writing file via sudo".to_string())),
    }

    if exit_code.unwrap_or(0) != 0 {
        let raw_err = String::from_utf8_lossy(&stderr);
        if raw_err.contains("__CT_IS_DIR__") {
            return Err(CoreError::Validation("Cannot edit a directory".to_string()));
        }
        if raw_err.contains("__CT_NOT_REGULAR__") {
            return Err(CoreError::Validation(
                "Only regular files can be opened in the text editor".to_string(),
            ));
        }
        let clean = raw_err
            .replace(SUDO_PROMPT_MARKER, "")
            .trim()
            .to_string();
        return Err(CoreError::Sftp(if clean.is_empty() {
            "Failed to write remote file via sudo".to_string()
        } else {
            format!("Failed to write remote file via sudo: {clean}")
        }));
    }
    Ok(())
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

/// Executes a non-interactive SSH command over `russh` with bounded stdout/stderr, timeout,
/// optional working directory, and optional `sudo` password injection via CoreTerm's sudo resolver.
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

    let mut channel = open_ssh_channel(handle, &sudo_ctx.cancel_token).await?;
    channel
        .exec(true, wire_cmd)
        .await
        .map_err(|e| map_russh_error("Failed to execute remote SSH command", e))?;

    if let Some(ref pw) = sudo_password {
        let line = Zeroizing::new(format!("{}\n", pw.as_str()));
        let _ = channel.data(line.as_bytes()).await;
        let _ = channel.eof().await;
    } else {
        let _ = channel.eof().await;
    }

    let mut stdout_buf = Vec::new();
    let mut stderr_buf = Vec::new();
    let mut truncated = false;
    let mut exit_code: Option<u32> = None;

    let collect_fut = async {
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => {
                    if stdout_buf.len() + data.len() > max_output_bytes {
                        truncated = true;
                    }
                    push_capped(&mut stdout_buf, &data, max_output_bytes);
                }
                ChannelMsg::ExtendedData { data, ext: 1 } => {
                    if stderr_buf.len() + data.len() > max_output_bytes {
                        truncated = true;
                    }
                    push_capped(&mut stderr_buf, &data, max_output_bytes);
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    exit_code = Some(exit_status);
                }
                ChannelMsg::Eof | ChannelMsg::Close => {}
                _ => {}
            }
        }
    };

    let wait_res = tokio::select! {
        _ = sudo_ctx.cancel_token.cancelled() => {
            let _ = channel.close().await;
            return Err(CoreError::Sftp("SSH command cancelled".to_string()));
        }
        res = tokio::time::timeout(Duration::from_secs(timeout_sec.clamp(1, 300)), collect_fut) => res,
    };

    if wait_res.is_err() {
        let _ = channel.close().await;
        return Err(CoreError::Sftp(format!(
            "SSH command timed out after {}s",
            timeout_sec.clamp(1, 300)
        )));
    }

    let stdout = String::from_utf8_lossy(&stdout_buf).into_owned();
    let mut stderr = String::from_utf8_lossy(&stderr_buf).into_owned();
    if use_sudo {
        stderr = stderr.replace(SUDO_PROMPT_MARKER, "").trim_start().to_string();
    }

    Ok(SshExecOutput {
        exit_code: exit_code.map(|c| c as i32).unwrap_or(-1),
        stdout,
        stderr,
        truncated,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_single_quote_escapes_embedded_quotes_safely() {
        assert_eq!(posix_single_quote("/etc/nginx/nginx.conf"), "'/etc/nginx/nginx.conf'");
        assert_eq!(posix_single_quote("/tmp/it's a $(cmd)"), "'/tmp/it'\\''s a $(cmd)'");
    }

    #[test]
    fn classifies_sudo_stderr_variants_accurately() {
        assert_eq!(
            classify_sudo_stderr("sudo: a password is required\n", Some(1), false),
            SudoAuthOutcome::PasswordRequired
        );
        assert_eq!(
            classify_sudo_stderr("sudo: interactive authentication is required\n", Some(1), false),
            SudoAuthOutcome::PasswordRequired
        );
        assert_eq!(
            classify_sudo_stderr("__CT_SUDO_PW__Sorry, try again.\n__CT_SUDO_PW__", Some(1), true),
            SudoAuthOutcome::WrongPassword
        );
        assert_eq!(
            classify_sudo_stderr("sudo: Authentication failed, try again.\n", Some(1), true),
            SudoAuthOutcome::WrongPassword
        );
        assert!(matches!(
            classify_sudo_stderr("chung is not in the sudoers file.", Some(1), true),
            SudoAuthOutcome::NotAllowed(_)
        ));
        assert!(matches!(
            classify_sudo_stderr("sudo: sorry, you must have a tty to run sudo (requiretty)", Some(1), false),
            SudoAuthOutcome::NotAllowed(_)
        ));
    }

    #[test]
    fn push_capped_enforces_strict_upper_bound() {
        let mut buf = Vec::new();
        push_capped(&mut buf, b"hello", 8);
        push_capped(&mut buf, b" world!", 8);
        push_capped(&mut buf, b"ignored", 8);
        assert_eq!(buf, b"hello wo");
    }
}
