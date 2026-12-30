use std::borrow::Cow;
use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::{Disconnect, Preferred};
use russh_sftp::client::SftpSession;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;

use crate::core::defaults::{SFTP_IO_TIMEOUT_SECS, SSH_CONNECT_TIMEOUT_SECS};
use crate::core::error::{CoreError, CoreResult};
use crate::core::net_rules::validate_ssh_endpoint;
use crate::core::remote_path::normalize_remote_path;
use crate::hosts::HostService;
use crate::infra::security::TabSecretStore;
use crate::ipc::dto::{HostFullConfigDto, LocalDriveDto, SftpStatusEventDto};
pub use crate::ipc::events::EVENT_SFTP_STATUS;
use crate::keys::KeyService;

use super::auth::{authenticate_session, RusshClientHandler, SftpAuthContext};
use super::channel_exec::{exec_ssh_command, SshExecOutput};
pub use super::error_map::{fmt_sftp_err, map_russh_error, map_sftp_error};
use super::prompts::PendingPromptSlots;
use super::sudo::{spawn_sudo_backend, SudoBackendState, SudoSessionContext};
use super::win_drives::discover_remote_windows_drives;

pub struct RemoteSftpClient {
    pub sftp: Arc<SftpSession>,
    pub home_path: String,
    pub drives: Vec<LocalDriveDto>,
    pub(super) handle: AsyncMutex<Option<client::Handle<RusshClientHandler>>>,
    pub(super) sudo_ctx: SudoSessionContext,
    pub(super) sudo_auth_gate: AsyncMutex<()>,
    sudo_backend: AsyncMutex<Option<SudoBackendState>>,
}

pub struct SftpConnectParams<'a> {
    pub tab_id: String,
    pub config: HostFullConfigDto,
    pub hosts: &'a HostService,
    pub keys: &'a KeyService,
    pub tab_secrets: &'a TabSecretStore,
    pub app: &'a AppHandle,
    pub prompts: PendingPromptSlots,
    pub cancel_token: CancellationToken,
}

impl RemoteSftpClient {
    pub async fn connect(params: SftpConnectParams<'_>) -> CoreResult<Self> {
        let SftpConnectParams {
            tab_id,
            config,
            hosts,
            keys,
            tab_secrets,
            app,
            prompts,
            cancel_token,
        } = params;

        let (host_str, user_str) = validate_ssh_endpoint(&config.host, &config.username)?;
        let host = host_str.to_string();
        let username = user_str.to_string();

        emit_status(app, &tab_id, &config.id, "CONNECTING", None, None);

        let mut ssh_cfg = client::Config {
            keepalive_interval: (config.options.server_alive_interval > 0)
                .then(|| Duration::from_secs(config.options.server_alive_interval.into())),
            keepalive_max: config.options.server_alive_count_max.max(1) as usize,
            nodelay: true,
            ..Default::default()
        };

        if config.options.compression {
            ssh_cfg.preferred = Preferred {
                compression: Cow::Borrowed(&[russh::compression::ZLIB, russh::compression::NONE]),
                ..Default::default()
            };
        }

        let handler = RusshClientHandler {
            tab_id: tab_id.clone(),
            host_id: config.id.clone(),
            host: host.clone(),
            port: config.port,
            strict_mode: config.options.strict_host_key_checking.clone(),
            app: app.clone(),
            prompts: prompts.clone(),
            cancel_token: cancel_token.clone(),
        };

        let mut session = tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            res = tokio::time::timeout(
                Duration::from_secs(SSH_CONNECT_TIMEOUT_SECS),
                client::connect(Arc::new(ssh_cfg), (host.as_str(), config.port), handler),
            ) => {
                match res {
                    Ok(conn) => conn.map_err(|e| map_russh_error("SSH connect failed", e))?,
                    Err(_) => return Err(CoreError::Sftp("SSH connection timed out".to_string())),
                }
            }
        };

        let auth_ctx = SftpAuthContext {
            tab_id: &tab_id,
            config: &config,
            hosts,
            keys,
            tab_secrets,
            app,
            prompts: &prompts,
            cancel_token: &cancel_token,
        };
        authenticate_session(&mut session, &auth_ctx).await?;

        let channel = tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            res = session.channel_open_session() => {
                res.map_err(|e| map_russh_error("Failed to open SSH session channel", e))?
            }
        };

        tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            res = channel.request_subsystem(true, "sftp") => {
                res.map_err(|e| map_russh_error("Failed to start SFTP subsystem", e))?;
            }
        }

        let sftp = tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            res = SftpSession::new(channel.into_stream()) => {
                res.map_err(|e| CoreError::Sftp(format!("Failed to initialize SFTP protocol: {e}")))?
            }
        };
        sftp.set_timeout(SFTP_IO_TIMEOUT_SECS);

        let home_path = tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            res = sftp.canonicalize(".") => {
                res.map(|p| normalize_remote_path(&p))
                    .unwrap_or_else(|_| "/".to_string())
            }
        };

        let sftp = Arc::new(sftp);
        let drives = tokio::select! {
            _ = cancel_token.cancelled() => {
                return Err(CoreError::Sftp("Connection cancelled".to_string()));
            }
            list = discover_remote_windows_drives(&sftp, &home_path) => list,
        };

        let saved_ssh_password =
            if config.auth_method == "PASSWORD" && config.password_mode == "NONE" {
                Some(zeroize::Zeroizing::new(String::new()))
            } else {
                hosts.get_secret(&config.id).ok().flatten()
            };
        let sudo_ctx = SudoSessionContext {
            tab_id: tab_id.clone(),
            host_id: config.id.clone(),
            host_label: if config.alias.trim().is_empty() {
                host.clone()
            } else {
                config.alias.trim().to_string()
            },
            username,
            saved_ssh_password,
            tab_secrets: tab_secrets.clone(),
            prompts,
            app: app.clone(),
            cancel_token,
        };

        emit_status(
            app,
            &tab_id,
            &config.id,
            "CONNECTED",
            Some(home_path.clone()),
            None,
        );

        Ok(Self {
            sftp,
            home_path,
            drives,
            handle: AsyncMutex::new(Some(session)),
            sudo_ctx,
            sudo_auth_gate: AsyncMutex::new(()),
            sudo_backend: AsyncMutex::new(None),
        })
    }

    pub async fn ensure_sudo_backend(&self) -> CoreResult<SudoBackendState> {
        let mut guard = self.sudo_backend.lock().await;
        if let Some(ref existing) = *guard {
            return Ok(existing.clone());
        }
        let spawned = spawn_sudo_backend(&self.handle, &self.sudo_ctx).await?;
        *guard = Some(spawned.clone());
        Ok(spawned)
    }

    pub async fn invalidate_sudo_backend(&self) {
        let mut guard = self.sudo_backend.lock().await;
        if let Some(SudoBackendState::Sftp(sess)) = guard.take() {
            let _ = sess.close().await;
        }
    }

    pub async fn session_for(&self, use_sudo: bool) -> CoreResult<Arc<SftpSession>> {
        if !use_sudo {
            return Ok(Arc::clone(&self.sftp));
        }
        match self.ensure_sudo_backend().await? {
            SudoBackendState::Sftp(sess) => Ok(sess),
            SudoBackendState::ShellOnly => Err(CoreError::Sftp(
                "Remote host does not provide an sftp-server binary for sudo SFTP".to_string(),
            )),
        }
    }

    pub async fn exec_command(
        &self,
        command: &str,
        cwd: Option<&str>,
        use_sudo: bool,
        timeout_sec: u64,
        max_output_bytes: usize,
    ) -> CoreResult<SshExecOutput> {
        if use_sudo {
            let _auth_guard = self.sudo_auth_gate.lock().await;
            exec_ssh_command(
                &self.handle,
                &self.sudo_ctx,
                command,
                cwd,
                true,
                timeout_sec,
                max_output_bytes,
            )
            .await
        } else {
            exec_ssh_command(
                &self.handle,
                &self.sudo_ctx,
                command,
                cwd,
                false,
                timeout_sec,
                max_output_bytes,
            )
            .await
        }
    }

    pub async fn open_direct_tcpip(
        &self,
        target_host: &str,
        target_port: u16,
        originator_ip: &str,
        originator_port: u16,
    ) -> CoreResult<russh::Channel<russh::client::Msg>> {
        let guard = self.handle.lock().await;
        let handle = guard
            .as_ref()
            .ok_or_else(|| CoreError::Sftp("SSH session handle is disconnected".to_string()))?;
        handle
            .channel_open_direct_tcpip(
                target_host.to_string(),
                u32::from(target_port),
                originator_ip.to_string(),
                u32::from(originator_port),
            )
            .await
            .map_err(|e| map_russh_error("Failed to open SSH port forward channel", e))
    }

    pub async fn disconnect(&self) {
        self.invalidate_sudo_backend().await;
        let _ = self.sftp.close().await;
        if let Some(handle) = self.handle.lock().await.take() {
            let _ = handle
                .disconnect(Disconnect::ByApplication, "User closed SFTP session", "en")
                .await;
        }
    }
}

pub fn emit_status(
    app: &AppHandle,
    tab_id: &str,
    host_id: &str,
    state: &str,
    cwd: Option<String>,
    error_message: Option<String>,
) {
    let _ = app.emit(
        EVENT_SFTP_STATUS,
        SftpStatusEventDto {
            tab_id: tab_id.to_string(),
            host_id: host_id.to_string(),
            state: state.to_string(),
            cwd,
            error_message,
        },
    );
}
