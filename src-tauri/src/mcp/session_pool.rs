use std::sync::Arc;

use tauri::AppHandle;

use crate::core::error::{CoreError, CoreResult};
use crate::hosts::HostService;
use crate::ipc::dto::HostFullConfigDto;
use crate::keys::KeyService;
use crate::sftp::session::RemoteSftpClient;
use crate::sftp::SftpSessionManager;

/// Resolves hosts by ID or alias and reuses pooled `russh` + SFTP sessions via `SftpSessionManager`.
#[derive(Clone)]
pub struct McpSessionPool {
    hosts: HostService,
    keys: KeyService,
    sftp_manager: SftpSessionManager,
    app: Option<AppHandle>,
}

impl McpSessionPool {
    pub fn new(
        hosts: HostService,
        keys: KeyService,
        sftp_manager: SftpSessionManager,
        app: Option<AppHandle>,
    ) -> Self {
        Self {
            hosts,
            keys,
            sftp_manager,
            app,
        }
    }

    pub fn hosts(&self) -> &HostService {
        &self.hosts
    }

    pub fn keys(&self) -> &KeyService {
        &self.keys
    }

    /// Resolves a host by exact `id` or case-insensitive `alias`.
    pub fn resolve_host(&self, host_ref: &str) -> CoreResult<HostFullConfigDto> {
        let needle = host_ref.trim();
        if needle.is_empty() {
            return Err(CoreError::Validation(
                "Host identifier or alias cannot be empty".to_string(),
            ));
        }
        if let Ok(detail) = self.hosts.get_detail(needle) {
            return Ok(detail);
        }
        let all = self.hosts.list(None, None, None)?;
        let matches: Vec<_> = all
            .into_iter()
            .filter(|h| h.alias.eq_ignore_ascii_case(needle))
            .collect();
        match matches.len() {
            1 => self.hosts.get_detail(&matches[0].id),
            0 => Err(CoreError::NotFound(format!(
                "Host '{needle}' not found. Call coreterm_list_hosts to see available hosts."
            ))),
            _ => Err(CoreError::Validation(format!(
                "Multiple hosts match alias '{needle}'. Please specify the exact host ID."
            ))),
        }
    }

    pub async fn get_client(
        &self,
        host_id: &str,
        force_reconnect: bool,
    ) -> CoreResult<Arc<RemoteSftpClient>> {
        let Some(ref app) = self.app else {
            return Err(CoreError::Sftp(
                "CoreTerm GUI handle is unavailable for SSH connection".to_string(),
            ));
        };
        self.sftp_manager
            .get_or_connect_mcp_client(app, &self.hosts, &self.keys, host_id, force_reconnect)
            .await
    }

    pub fn disconnect_all(&self) {
        if let Some(ref app) = self.app {
            self.sftp_manager.disconnect_mcp_sessions(app);
        }
    }
}
