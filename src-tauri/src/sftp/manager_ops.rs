use crate::core::error::CoreResult;
use crate::ipc::dto::{
    FileContentDto, FileWriteResultDto, SftpEntryDto, SftpTransferJobDto,
};

use super::manager::SftpSessionManager;

impl SftpSessionManager {
    pub async fn elevate_sudo(&self, tab_id: &str) -> CoreResult<()> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.ensure_sudo_backend().await.map(|_| ())
    }

    pub async fn remote_list_dir(
        &self,
        tab_id: &str,
        path: &str,
        use_sudo: bool,
    ) -> CoreResult<(String, Vec<SftpEntryDto>)> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.list_dir(path, use_sudo).await
    }

    pub async fn remote_create_dir(
        &self,
        tab_id: &str,
        parent_dir: &str,
        name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.create_dir(parent_dir, name, use_sudo).await
    }

    pub async fn remote_create_file(
        &self,
        tab_id: &str,
        parent_dir: &str,
        name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.create_file(parent_dir, name, use_sudo).await
    }

    pub async fn remote_read_file(
        &self,
        tab_id: &str,
        path: &str,
        use_sudo: bool,
    ) -> CoreResult<FileContentDto> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.read_text_file(path, use_sudo).await
    }

    pub async fn remote_write_file(
        &self,
        tab_id: &str,
        path: &str,
        content: &str,
        use_sudo: bool,
    ) -> CoreResult<FileWriteResultDto> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.write_text_file(path, content, use_sudo).await
    }

    pub async fn remote_rename(
        &self,
        tab_id: &str,
        old_path: &str,
        new_name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.rename_entry(old_path, new_name, use_sudo).await
    }

    pub async fn remote_delete(
        &self,
        tab_id: &str,
        paths: Vec<String>,
        use_sudo: bool,
    ) -> CoreResult<()> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.delete_entries(&paths, use_sudo).await
    }

    pub async fn remote_chmod(
        &self,
        tab_id: &str,
        path: &str,
        mode: u32,
        use_sudo: bool,
    ) -> CoreResult<()> {
        let (client, _) = self.connected_parts(tab_id)?;
        client.chmod(path, mode, use_sudo).await
    }

    pub async fn enqueue_uploads(
        &self,
        tab_id: &str,
        local_paths: Vec<String>,
        remote_dir: String,
        conflict_policy: String,
        use_sudo: bool,
    ) -> CoreResult<Vec<SftpTransferJobDto>> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers
            .enqueue_uploads(local_paths, remote_dir, conflict_policy, use_sudo)
            .await
    }

    pub async fn enqueue_downloads(
        &self,
        tab_id: &str,
        remote_paths: Vec<String>,
        local_dir: String,
        conflict_policy: String,
        use_sudo: bool,
    ) -> CoreResult<Vec<SftpTransferJobDto>> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers
            .enqueue_downloads(remote_paths, local_dir, conflict_policy, use_sudo)
            .await
    }

    pub fn pause_transfer(&self, tab_id: &str, job_id: &str) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.pause_job(job_id)
    }

    pub fn resume_transfer(&self, tab_id: &str, job_id: &str) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.resume_job(job_id)
    }

    pub fn retry_transfer_sudo(&self, tab_id: &str, job_id: &str) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.retry_job_with_sudo(job_id)
    }

    pub fn cancel_transfer(&self, tab_id: &str, job_id: &str) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.cancel_job(job_id)
    }

    pub fn resolve_conflict(
        &self,
        tab_id: &str,
        conflict_id: &str,
        action: &str,
        apply_to_all: bool,
    ) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.resolve_conflict(conflict_id, action, apply_to_all)
    }

    pub fn resolve_sudo_prompt(
        &self,
        tab_id: &str,
        prompt_id: &str,
        use_sudo: bool,
        apply_to_all: bool,
    ) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.resolve_sudo_prompt(prompt_id, use_sudo, apply_to_all)
    }

    pub fn list_transfers(&self, tab_id: &str) -> CoreResult<Vec<SftpTransferJobDto>> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        Ok(transfers.list_jobs())
    }

    pub fn clear_finished_transfers(&self, tab_id: &str) -> CoreResult<()> {
        let (_, transfers) = self.connected_parts(tab_id)?;
        transfers.clear_finished();
        Ok(())
    }
}
