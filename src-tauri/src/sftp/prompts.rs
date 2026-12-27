use std::sync::{Arc, Mutex};

use russh::keys::PublicKey;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::core::error::{CoreError, CoreResult};
use crate::ipc::dto::SftpAuthPromptEventDto;
pub use crate::ipc::events::EVENT_SFTP_AUTH_PROMPT;
use crate::ssh::known_hosts::{record_known_host, remove_host_from_known_hosts};

pub struct PendingHostKeyChallenge {
    pub host: String,
    pub port: u16,
    pub pubkey: PublicKey,
    pub tx: oneshot::Sender<bool>,
}

pub type SftpSecretResponse = Option<(Zeroizing<String>, bool, Option<bool>)>;

pub struct PendingSecretChallenge {
    pub prompt_type: String,
    pub tx: oneshot::Sender<SftpSecretResponse>,
}

#[derive(Clone, Default)]
pub struct PendingPromptSlots {
    pub host_key: Arc<Mutex<Option<PendingHostKeyChallenge>>>,
    pub secret: Arc<Mutex<Option<PendingSecretChallenge>>>,
}

impl PendingPromptSlots {
    pub fn cancel_all(&self) {
        if let Ok(mut guard) = self.host_key.lock() {
            if let Some(ch) = guard.take() {
                let _ = ch.tx.send(false);
            }
        }
        if let Ok(mut guard) = self.secret.lock() {
            if let Some(ch) = guard.take() {
                let _ = ch.tx.send(None);
            }
        }
    }
}

pub fn apply_host_key_decision(
    slots: &PendingPromptSlots,
    action: &str,
) -> CoreResult<Option<(String, u16)>> {
    let mut guard = slots
        .host_key
        .lock()
        .map_err(|_| CoreError::Internal("Host key prompt lock poisoned".to_string()))?;
    let Some(challenge) = guard.take() else {
        return Err(CoreError::NotFound(
            "No pending SFTP host key verification prompt".to_string(),
        ));
    };

    let info = (challenge.host.clone(), challenge.port);
    match action {
        "ACCEPT" => {
            record_known_host(&challenge.host, challenge.port, &challenge.pubkey)?;
            let _ = challenge.tx.send(true);
            Ok(Some(info))
        }
        "REMOVE_OLD_AND_ACCEPT" => {
            remove_host_from_known_hosts(&challenge.host, challenge.port);
            record_known_host(&challenge.host, challenge.port, &challenge.pubkey)?;
            let _ = challenge.tx.send(true);
            Ok(Some(info))
        }
        "REJECT" => {
            let _ = challenge.tx.send(false);
            Ok(None)
        }
        other => {
            let _ = challenge.tx.send(false);
            Err(CoreError::Validation(format!(
                "Unsupported host key action: {other}"
            )))
        }
    }
}

pub fn deliver_secret_decision(
    slots: &PendingPromptSlots,
    secret: SftpSecretResponse,
) -> CoreResult<()> {
    let mut guard = slots
        .secret
        .lock()
        .map_err(|_| CoreError::Internal("Secret prompt lock poisoned".to_string()))?;
    let Some(challenge) = guard.take() else {
        return Err(CoreError::NotFound(
            "No pending SFTP authentication prompt".to_string(),
        ));
    };
    let _ = challenge.tx.send(secret);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn request_secret_from_user(
    app: &AppHandle,
    prompts: &PendingPromptSlots,
    cancel_token: &CancellationToken,
    tab_id: &str,
    host_id: &str,
    prompt_type: &str,
    prompt_text: &str,
    attempt: u8,
) -> CoreResult<SftpSecretResponse> {
    let (tx, rx) = oneshot::channel();
    {
        let mut slot = prompts
            .secret
            .lock()
            .map_err(|_| CoreError::Internal("Secret prompt lock poisoned".to_string()))?;
        *slot = Some(PendingSecretChallenge {
            prompt_type: prompt_type.to_string(),
            tx,
        });
    }

    let _ = app.emit(
        EVENT_SFTP_AUTH_PROMPT,
        SftpAuthPromptEventDto {
            tab_id: tab_id.to_string(),
            host_id: host_id.to_string(),
            prompt_type: prompt_type.to_string(),
            prompt_text: prompt_text.to_string(),
            attempt,
        },
    );

    tokio::select! {
        _ = cancel_token.cancelled() => Err(CoreError::Sftp("Connection cancelled".to_string())),
        ans = rx => Ok(ans.unwrap_or(None)),
    }
}
