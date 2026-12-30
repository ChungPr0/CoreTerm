use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh_sftp::client::SftpSession;
use tauri::AppHandle;
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::core::defaults::SFTP_IO_TIMEOUT_SECS;
use crate::core::error::{CoreError, CoreResult};
use crate::infra::security::{TabSecretKind, TabSecretStore};

use super::auth::RusshClientHandler;
use super::channel_exec::{
    open_ssh_channel, posix_single_quote, run_channel_exec, ChannelExecSpec,
    SFTP_SERVER_CANDIDATES,
};
use super::error_map::map_russh_error;
use super::prompts::{request_secret_from_user, PendingPromptSlots};

pub(super) const SUDO_PROMPT_MARKER: &str = "__CT_SUDO_PW__";
const SUDO_OK_MARKER: &str = "__CT_SUDO_OK__";
const NO_SFTP_SERVER_MARKER: &str = "__CT_NO_SFTP_SERVER__";
const SUDO_VERIFY_TIMEOUT_SECS: u64 = 15;
const SUDO_FILE_IO_TIMEOUT_SECS: u64 = 30;
const SUDO_MAX_STDERR_BYTES: usize = 64 * 1024;
const SUDO_MAX_PROBE_STDOUT_BYTES: usize = 64 * 1024;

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

pub(super) fn build_sudo_exec_cmd(use_password: bool, inner_sh_script: &str) -> String {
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
    let clean = stderr.replace(SUDO_PROMPT_MARKER, "").trim().to_string();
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
    let cmd = build_sudo_exec_cmd(password.is_some(), &format!("printf '{SUDO_OK_MARKER}'"));
    let res = run_channel_exec(
        handle,
        cancel_token,
        ChannelExecSpec {
            command: &cmd,
            password,
            stdin_payload: None,
            timeout_sec: SUDO_VERIFY_TIMEOUT_SECS,
            max_stdout_bytes: SUDO_MAX_PROBE_STDOUT_BYTES,
            max_stderr_bytes: SUDO_MAX_STDERR_BYTES,
            exec_err_prefix: "Failed to execute sudo probe",
            timeout_err: "Timed out while verifying sudo access",
        },
    )
    .await?;

    if String::from_utf8_lossy(&res.stdout).contains(SUDO_OK_MARKER) {
        return Ok(SudoAuthOutcome::Authenticated);
    }
    let err_text = String::from_utf8_lossy(&res.stderr);
    Ok(classify_sudo_stderr(&err_text, res.exit_code, password.is_some()))
}

pub async fn resolve_sudo_credential(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
) -> CoreResult<Option<Zeroizing<String>>> {
    match run_sudo_probe(handle, None, &ctx.cancel_token).await? {
        SudoAuthOutcome::Authenticated => return Ok(None),
        SudoAuthOutcome::PasswordRequired | SudoAuthOutcome::WrongPassword => {}
        SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
            return Err(CoreError::Sftp(msg));
        }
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
        if !tried.iter().any(|t| t.as_str() == pw.as_str()) {
            match run_sudo_probe(handle, Some(pw.as_str()), &ctx.cancel_token).await? {
                SudoAuthOutcome::Authenticated => {
                    ctx.tab_secrets.set_sudo_password(&ctx.host_id, pw.clone());
                    return Ok(Some(pw));
                }
                SudoAuthOutcome::NotAllowed(msg) | SudoAuthOutcome::Failed(msg) => {
                    return Err(CoreError::Sftp(msg));
                }
                SudoAuthOutcome::WrongPassword | SudoAuthOutcome::PasswordRequired => {
                    if !pw.is_empty() {
                        auto_failed = true;
                    }
                    tried.push(pw);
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
        let prompt_text = format!("[sudo] password for {}@{}:", ctx.username, ctx.host_label);
        let Some((pw, _, _)) = request_secret_from_user(
            &ctx.app,
            &ctx.prompts,
            &ctx.cancel_token,
            &ctx.tab_id,
            &ctx.host_id,
            "SUDO_PASSWORD",
            &prompt_text,
            attempt,
        )
        .await?
        else {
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
    let probe_script = format!(
        "for p in {SFTP_SERVER_CANDIDATES}; do [ -x \"$p\" ] && printf '__CT_HAS_SFTP__' && exit 0; done; \
         command -v sftp-server >/dev/null 2>&1 && printf '__CT_HAS_SFTP__' && exit 0; \
         echo {NO_SFTP_SERVER_MARKER} >&2; exit 127"
    );
    let cmd = build_sudo_exec_cmd(password.is_some(), &probe_script);
    let Ok(res) = run_channel_exec(
        handle,
        cancel_token,
        ChannelExecSpec {
            command: &cmd,
            password,
            stdin_payload: None,
            timeout_sec: SUDO_VERIFY_TIMEOUT_SECS,
            max_stdout_bytes: SUDO_MAX_PROBE_STDOUT_BYTES,
            max_stderr_bytes: SUDO_MAX_STDERR_BYTES,
            exec_err_prefix: "Failed to check remote sftp-server",
            timeout_err: "Timed out checking remote sftp-server",
        },
    )
    .await
    else {
        return Ok(false);
    };

    if String::from_utf8_lossy(&res.stdout).contains("__CT_HAS_SFTP__") {
        return Ok(true);
    }
    let _ = String::from_utf8_lossy(&res.stderr).contains(NO_SFTP_SERVER_MARKER);
    Ok(false)
}

pub async fn spawn_sudo_backend(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
) -> CoreResult<SudoBackendState> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let has_sftp_server = probe_sftp_server_available(
        handle,
        cred.as_deref().map(String::as_str),
        &ctx.cancel_token,
    )
    .await?;
    if !has_sftp_server {
        return Ok(SudoBackendState::ShellOnly);
    }

    let launch_script = format!(
        "for p in {SFTP_SERVER_CANDIDATES}; do [ -x \"$p\" ] && exec \"$p\"; done; \
         command -v sftp-server >/dev/null 2>&1 && exec sftp-server; \
         echo {NO_SFTP_SERVER_MARKER} >&2; exit 127"
    );
    let channel = open_ssh_channel(handle, &ctx.cancel_token).await?;
    let cmd = build_sudo_exec_cmd(cred.is_some(), &launch_script);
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

fn check_shell_file_io_stderr(stderr_bytes: &[u8], exit_code: Option<u32>, err_prefix: &str) -> CoreResult<()> {
    let err_str = String::from_utf8_lossy(stderr_bytes);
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
            err_prefix.to_string()
        } else {
            format!("{err_prefix}: {clean}")
        }));
    }
    Ok(())
}

/// Shell fallback for reading small editable text files when remote host only has `internal-sftp`.
pub async fn sudo_shell_read_file(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
    path: &str,
    max_bytes: u64,
) -> CoreResult<Vec<u8>> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let p = posix_single_quote(path);
    let inner = format!(
        "if [ -d {p} ]; then echo '__CT_IS_DIR__' >&2; exit 21; fi; \
         if [ -L {p} ] || [ ! -f {p} ]; then echo '__CT_NOT_REGULAR__' >&2; exit 22; fi; \
         cat -- {p}"
    );
    let cmd = build_sudo_exec_cmd(cred.is_some(), &inner);
    let res = run_channel_exec(
        handle,
        &ctx.cancel_token,
        ChannelExecSpec {
            command: &cmd,
            password: cred.as_deref().map(String::as_str),
            stdin_payload: None,
            timeout_sec: SUDO_FILE_IO_TIMEOUT_SECS,
            max_stdout_bytes: (max_bytes as usize).saturating_add(1),
            max_stderr_bytes: SUDO_MAX_STDERR_BYTES,
            exec_err_prefix: "Failed to read file via sudo",
            timeout_err: "Timed out reading file via sudo",
        },
    )
    .await?;

    check_shell_file_io_stderr(&res.stderr, res.exit_code, "Failed to read remote file via sudo")?;
    Ok(res.stdout)
}

/// Shell fallback for writing small editable text files when remote host only has `internal-sftp`.
pub async fn sudo_shell_write_file(
    handle: &AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    ctx: &SudoSessionContext,
    path: &str,
    content: &[u8],
) -> CoreResult<()> {
    let cred = resolve_sudo_credential(handle, ctx).await?;
    let p = posix_single_quote(path);
    let inner = format!(
        "if [ -d {p} ]; then echo '__CT_IS_DIR__' >&2; exit 21; fi; \
         if [ -L {p} ] || ( [ -e {p} ] && [ ! -f {p} ] ); then echo '__CT_NOT_REGULAR__' >&2; exit 22; fi; \
         umask 077; cat > {p}"
    );
    let cmd = build_sudo_exec_cmd(cred.is_some(), &inner);
    let res = run_channel_exec(
        handle,
        &ctx.cancel_token,
        ChannelExecSpec {
            command: &cmd,
            password: cred.as_deref().map(String::as_str),
            stdin_payload: Some(content),
            timeout_sec: SUDO_FILE_IO_TIMEOUT_SECS,
            max_stdout_bytes: 1024,
            max_stderr_bytes: SUDO_MAX_STDERR_BYTES,
            exec_err_prefix: "Failed to write file via sudo",
            timeout_err: "Timed out writing file via sudo",
        },
    )
    .await?;

    check_shell_file_io_stderr(&res.stderr, res.exit_code, "Failed to write remote file via sudo")
}

#[cfg(test)]
mod tests {
    use super::*;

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
            classify_sudo_stderr(
                "sudo: sorry, you must have a tty to run sudo (requiretty)",
                Some(1),
                false
            ),
            SudoAuthOutcome::NotAllowed(_)
        ));
    }
}
