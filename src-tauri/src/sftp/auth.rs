use std::sync::Arc;

use russh::client::{self, AuthResult, DisconnectReason, KeyboardInteractiveAuthResponse};
use russh::keys::{self, PrivateKeyWithHashAlg};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::core::error::{dedupe_error_text, CoreError, CoreResult};
use crate::hosts::HostService;
use crate::infra::security::{TabSecretKind, TabSecretStore};
use crate::ipc::dto::{HostFullConfigDto, SftpHostKeyPromptEventDto};
pub use crate::ipc::events::{EVENT_HOST_UPDATED, EVENT_SFTP_HOST_KEY_PROMPT};
use crate::keys::KeyService;
use crate::ssh::known_hosts::{verify_server_host_key, HostKeyCheckOutcome};

use super::prompts::{
    request_secret_from_user, PendingHostKeyChallenge, PendingPromptSlots,
};
use super::session::{emit_status, map_russh_error};

pub struct RusshClientHandler {
    pub tab_id: String,
    pub host_id: String,
    pub host: String,
    pub port: u16,
    pub strict_mode: String,
    pub app: AppHandle,
    pub prompts: PendingPromptSlots,
    pub cancel_token: CancellationToken,
}

impl client::Handler for RusshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pubkey = server_public_key.public_key();
        match verify_server_host_key(&self.host, self.port, &self.strict_mode, &pubkey) {
            HostKeyCheckOutcome::Trusted => Ok(true),
            HostKeyCheckOutcome::PromptRequired {
                reason,
                algorithm,
                fingerprint,
            } => {
                let (tx, rx) = oneshot::channel();
                {
                    let mut slot = self
                        .prompts
                        .host_key
                        .lock()
                        .map_err(|_| russh::Error::Disconnect)?;
                    *slot = Some(PendingHostKeyChallenge {
                        host: self.host.clone(),
                        port: self.port,
                        pubkey,
                        tx,
                    });
                }

                let _ = self.app.emit(
                    EVENT_SFTP_HOST_KEY_PROMPT,
                    SftpHostKeyPromptEventDto {
                        tab_id: self.tab_id.clone(),
                        host_id: self.host_id.clone(),
                        host: self.host.clone(),
                        port: self.port,
                        algorithm,
                        fingerprint,
                        reason,
                    },
                );

                tokio::select! {
                    _ = self.cancel_token.cancelled() => Ok(false),
                    decision = rx => Ok(decision.unwrap_or(false)),
                }
            }
        }
    }

    async fn disconnected(
        &mut self,
        reason: DisconnectReason<Self::Error>,
    ) -> Result<(), Self::Error> {
        if !self.cancel_token.is_cancelled() {
            match &reason {
                DisconnectReason::ReceivedDisconnect(info) => {
                    let msg = info.message.trim();
                    let err_opt = (!msg.is_empty()).then(|| dedupe_error_text(msg));
                    emit_status(
                        &self.app,
                        &self.tab_id,
                        &self.host_id,
                        "DISCONNECTED",
                        None,
                        err_opt,
                    );
                }
                DisconnectReason::Error(err) => {
                    emit_status(
                        &self.app,
                        &self.tab_id,
                        &self.host_id,
                        "ERROR",
                        None,
                        Some(dedupe_error_text(&err.to_string())),
                    );
                }
            }
        }

        match reason {
            DisconnectReason::ReceivedDisconnect(_) => Ok(()),
            DisconnectReason::Error(err) => Err(err),
        }
    }
}

pub struct SftpAuthContext<'a> {
    pub tab_id: &'a str,
    pub config: &'a HostFullConfigDto,
    pub hosts: &'a HostService,
    pub keys: &'a KeyService,
    pub tab_secrets: &'a TabSecretStore,
    pub app: &'a AppHandle,
    pub prompts: &'a PendingPromptSlots,
    pub cancel_token: &'a CancellationToken,
}

pub async fn authenticate_session(
    session: &mut client::Handle<RusshClientHandler>,
    ctx: &SftpAuthContext<'_>,
) -> CoreResult<()> {
    let username = ctx.config.username.trim();
    match ctx.config.auth_method.as_str() {
        "SSH_KEY" => {
            let key_path = ctx
                .config
                .private_key_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    CoreError::Validation(
                        "SSH_KEY authentication requires a valid private_key_path".to_string(),
                    )
                })?;

            let priv_key = load_private_key_with_prompts(key_path, ctx).await?;
            let hash_alg = if priv_key.algorithm().is_rsa() {
                session
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|e| map_russh_error("Failed to negotiate RSA hash", e))?
                    .flatten()
            } else {
                None
            };

            let key_with_hash = PrivateKeyWithHashAlg::new(Arc::new(priv_key), hash_alg);
            let res = session
                .authenticate_publickey(username, key_with_hash)
                .await
                .map_err(|e| map_russh_error("Public key authentication failed", e))?;
            if res.success() {
                Ok(())
            } else {
                Err(CoreError::Sftp(
                    "SSH server rejected the private key".to_string(),
                ))
            }
        }
        "PASSWORD" => authenticate_password_with_prompts(session, ctx).await,
        other => Err(CoreError::Validation(format!(
            "Unsupported auth_method: {other}"
        ))),
    }
}

async fn load_private_key_with_prompts(
    key_path: &str,
    ctx: &SftpAuthContext<'_>,
) -> CoreResult<keys::PrivateKey> {
    match keys::load_secret_key(key_path, None) {
        Ok(key) => return Ok(key),
        Err(keys::Error::KeyIsEncrypted) => {}
        Err(e) => {
            return Err(CoreError::Sftp(format!(
                "Failed to load SSH private key '{key_path}': {e}"
            )));
        }
    }

    let mut auto_failed = false;
    let mut tried_tab_pass: Option<Zeroizing<String>> = None;
    if let Some(tab_pass) =
        ctx.tab_secrets
            .get(ctx.tab_id, &ctx.config.id, TabSecretKind::KeyPassphrase)
    {
        if let Ok(key) = keys::load_secret_key(key_path, Some(tab_pass.as_str())) {
            return Ok(key);
        }
        ctx.tab_secrets
            .remove(ctx.tab_id, &ctx.config.id, TabSecretKind::KeyPassphrase);
        tried_tab_pass = Some(tab_pass);
        auto_failed = true;
    }

    if let Some(ref key_id) = ctx.config.ssh_key_id {
        if let Ok(Some(saved_pass)) = ctx.keys.get_secret(key_id) {
            if tried_tab_pass.as_deref() != Some(&saved_pass) {
                if let Ok(key) = keys::load_secret_key(key_path, Some(saved_pass.as_str())) {
                    return Ok(key);
                }
                auto_failed = true;
            }
        }
    }

    for retry in 1..=3u8 {
        let prompt_text = format!("Enter passphrase for key {key_path}");
        let attempt = if auto_failed {
            retry.saturating_add(1)
        } else {
            retry
        };
        let Some((secret, save_to_vault, _)) = request_secret_from_user(
            ctx.app,
            ctx.prompts,
            ctx.cancel_token,
            ctx.tab_id,
            &ctx.config.id,
            "KEY_PASSPHRASE",
            &prompt_text,
            attempt,
        )
        .await?
        else {
            return Err(CoreError::Sftp(
                "Key passphrase prompt was cancelled".to_string(),
            ));
        };

        if let Ok(key) = keys::load_secret_key(key_path, Some(secret.as_str())) {
            ctx.tab_secrets.set_with_key(
                ctx.tab_id,
                &ctx.config.id,
                TabSecretKind::KeyPassphrase,
                secret.clone(),
                ctx.config.ssh_key_id.as_deref(),
            );
            if save_to_vault {
                if let Some(ref key_id) = ctx.config.ssh_key_id {
                    let _ = ctx.keys.save_secret(key_id, secret.as_str());
                }
            }
            return Ok(key);
        }
    }

    Err(CoreError::Sftp(
        "Invalid SSH key passphrase after 3 attempts".to_string(),
    ))
}

async fn authenticate_password_with_prompts(
    session: &mut client::Handle<RusshClientHandler>,
    ctx: &SftpAuthContext<'_>,
) -> CoreResult<()> {
    let username = ctx.config.username.trim();
    let mut auto_failed = false;
    let mut tried_tab_pw: Option<Zeroizing<String>> = None;
    if ctx.config.password_mode == "NONE" {
        let none_res = session
            .authenticate_none(username)
            .await
            .map_err(|e| map_russh_error("Passwordless authentication error", e))?;
        if none_res.success() {
            return Ok(());
        }
    }

    if let Some(tab_pw) =
        ctx.tab_secrets
            .get(ctx.tab_id, &ctx.config.id, TabSecretKind::Password)
    {
        if try_password_and_kbd(session, username, tab_pw.as_str()).await? {
            return Ok(());
        }
        ctx.tab_secrets
            .remove(ctx.tab_id, &ctx.config.id, TabSecretKind::Password);
        auto_failed = !tab_pw.is_empty();
        tried_tab_pw = Some(tab_pw);
    }

    if ctx.config.password_mode == "NONE" {
        if tried_tab_pw.as_deref().map(String::as_str) != Some("") {
            if try_password_and_kbd(session, username, "").await? {
                return Ok(());
            }
        }
    } else if let Ok(Some(saved_pw)) = ctx.hosts.get_secret(&ctx.config.id) {
        if tried_tab_pw.as_deref() != Some(&saved_pw) {
            if try_password_and_kbd(session, username, saved_pw.as_str()).await? {
                return Ok(());
            }
            auto_failed = true;
        }
    }

    for retry in 1..=3u8 {
        let prompt_text = format!(
            "{}@{}:{} password:",
            username,
            ctx.config.host.trim(),
            ctx.config.port
        );
        let attempt = if auto_failed {
            retry.saturating_add(1)
        } else {
            retry
        };
        let Some((secret, save_to_vault, auto_reconnect)) = request_secret_from_user(
            ctx.app,
            ctx.prompts,
            ctx.cancel_token,
            ctx.tab_id,
            &ctx.config.id,
            "PASSWORD",
            &prompt_text,
            attempt,
        )
        .await?
        else {
            return Err(CoreError::Sftp("Authentication cancelled".to_string()));
        };

        if try_password_and_kbd(session, username, secret.as_str()).await? {
            ctx.tab_secrets.set(
                ctx.tab_id,
                &ctx.config.id,
                TabSecretKind::Password,
                secret.clone(),
            );
            if save_to_vault
                && !secret.is_empty()
                && ctx
                    .hosts
                    .save_secret(&ctx.config.id, secret.as_str(), auto_reconnect)
                    .is_ok()
            {
                if let Ok(updated) = ctx.hosts.get_detail(&ctx.config.id) {
                    let _ = ctx.app.emit(EVENT_HOST_UPDATED, updated);
                }
            }
            return Ok(());
        }
    }

    Err(CoreError::Sftp(
        "Authentication failed after 3 attempts".to_string(),
    ))
}

fn should_autofill_kbd_prompts(prompts: &[russh::client::Prompt]) -> bool {
    prompts.len() == 1 && !prompts[0].echo
}

async fn try_password_and_kbd(
    session: &mut client::Handle<RusshClientHandler>,
    username: &str,
    password: &str,
) -> CoreResult<bool> {
    let auth_res = session
        .authenticate_password(username, password)
        .await
        .map_err(|e| map_russh_error("Password authentication error", e))?;
    if auth_res.success() {
        return Ok(true);
    }

    if let AuthResult::Failure {
        remaining_methods, ..
    } = auth_res
    {
        if remaining_methods.contains(&russh::MethodKind::KeyboardInteractive) {
            const MAX_KBD_INTERACTIVE_ROUNDS: usize = 8;
            let mut kbd = session
                .authenticate_keyboard_interactive_start(username, None)
                .await
                .map_err(|e| map_russh_error("Keyboard-interactive auth error", e))?;
            for _ in 0..MAX_KBD_INTERACTIVE_ROUNDS {
                match kbd {
                    KeyboardInteractiveAuthResponse::Success => return Ok(true),
                    KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
                    KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        if !should_autofill_kbd_prompts(&prompts) {
                            return Ok(false);
                        }
                        let mut answers = Zeroizing::new(vec![password.to_string()]);
                        let res = session
                            .authenticate_keyboard_interactive_respond(std::mem::take(
                                &mut *answers,
                            ))
                            .await
                            .map_err(|e| {
                                map_russh_error("Keyboard-interactive response error", e)
                            });
                        drop(answers);
                        kbd = res?;
                    }
                }
            }
            return Ok(false);
        }
    }

    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::client::Prompt;

    #[test]
    fn keyboard_interactive_autofill_requires_single_hidden_prompt() {
        assert!(!should_autofill_kbd_prompts(&[]));
        assert!(should_autofill_kbd_prompts(&[Prompt {
            prompt: "Password: ".to_string(),
            echo: false,
        }]));
        assert!(!should_autofill_kbd_prompts(&[Prompt {
            prompt: "Verification code: ".to_string(),
            echo: true,
        }]));
        assert!(!should_autofill_kbd_prompts(&[
            Prompt {
                prompt: "Password: ".to_string(),
                echo: false,
            },
            Prompt {
                prompt: "OTP: ".to_string(),
                echo: false,
            },
        ]));
    }
}
