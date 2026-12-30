use uuid::Uuid;
use zeroize::Zeroizing;

use crate::core::error::{CoreError, CoreResult};
use crate::infra::db::host_repo::HostRowWrite;
use crate::infra::db::{group_repo, host_repo, port_forward_repo, ssh_options_repo, SqliteDb};
use crate::infra::security::SecretVault;
use crate::ipc::dto::{
    CreateHostRequestDto, DeleteResultDto, HostFullConfigDto, HostProfileSummaryDto,
    PortForwardRuleDto, PortForwardToggleResultDto, SavePortForwardDto, UpdateHostRequestDto,
    UpdateSshOptionsFieldsDto, UpsertPortForwardRequestDto,
};

use super::policy::{
    plan_password_binding, resolve_host_key_binding, validate_host_fields, validate_port_forwards,
    PendingVaultOp,
};

struct HostSaveInput {
    existing_id: Option<String>,
    alias: String,
    host: String,
    port: u16,
    username: String,
    group_name: String,
    tags: Vec<String>,
    auth_method: String,
    ssh_key_id: Option<String>,
    private_key_path: Option<String>,
    password_mode: Option<String>,
    password: Option<String>,
    options: Option<UpdateSshOptionsFieldsDto>,
    port_forwards: Option<Vec<SavePortForwardDto>>,
}

#[derive(Clone)]
pub struct HostService {
    db: SqliteDb,
    vault: SecretVault,
}

impl HostService {
    pub fn new(db: SqliteDb, vault: SecretVault) -> Self {
        Self { db, vault }
    }

    pub fn list(
        &self,
        group_filter: Option<String>,
        tag_filter: Option<String>,
        search_query: Option<String>,
    ) -> CoreResult<Vec<HostProfileSummaryDto>> {
        let conn = self.db.lock_conn()?;
        host_repo::list(&conn, group_filter, tag_filter, search_query)
    }

    pub fn get_detail(&self, host_id: &str) -> CoreResult<HostFullConfigDto> {
        let conn = self.db.lock_conn()?;
        host_repo::get_detail(&conn, host_id)
    }

    pub fn create(&self, req: CreateHostRequestDto) -> CoreResult<HostFullConfigDto> {
        self.save_host(HostSaveInput {
            existing_id: None,
            alias: req.alias,
            host: req.host,
            port: req.port,
            username: req.username,
            group_name: req.group_name,
            tags: req.tags,
            auth_method: req.auth_method,
            ssh_key_id: req.ssh_key_id,
            private_key_path: req.private_key_path,
            password_mode: req.password_mode,
            password: req.password,
            options: req.options,
            port_forwards: req.port_forwards,
        })
    }

    pub fn update(&self, req: UpdateHostRequestDto) -> CoreResult<HostFullConfigDto> {
        self.save_host(HostSaveInput {
            existing_id: Some(req.id),
            alias: req.alias,
            host: req.host,
            port: req.port,
            username: req.username,
            group_name: req.group_name,
            tags: req.tags,
            auth_method: req.auth_method,
            ssh_key_id: req.ssh_key_id,
            private_key_path: req.private_key_path,
            password_mode: req.password_mode,
            password: req.password,
            options: req.options,
            port_forwards: req.port_forwards,
        })
    }

    fn save_host(&self, input: HostSaveInput) -> CoreResult<HostFullConfigDto> {
        validate_host_fields(
            &input.alias,
            &input.host,
            input.port,
            &input.username,
            &input.auth_method,
        )?;
        if let Some(ref rules) = input.port_forwards {
            validate_port_forwards(rules)?;
        }

        let mut conn = self.db.lock_conn()?;
        let (host_id, is_update, old_secret_ref) = match input.existing_id {
            Some(id) => {
                let existing = host_repo::find_secret_ref(&conn, &id)?
                    .ok_or_else(|| CoreError::NotFound(format!("Host profile not found: {id}")))?;
                (id, true, existing)
            }
            None => (Uuid::new_v4().to_string(), false, None),
        };

        let (resolved_key_id, resolved_key_path) = resolve_host_key_binding(
            &conn,
            &input.auth_method,
            input.ssh_key_id.as_deref(),
            input.private_key_path.as_deref(),
        )?;

        let (password_mode, secret_ref_id, pending_vault) = plan_password_binding(
            &host_id,
            &input.auth_method,
            input.password_mode.as_deref(),
            input.password.as_deref(),
            old_secret_ref,
        )?;

        let disallow_auto_reconnect =
            input.auth_method == "PASSWORD" && password_mode == "PROMPT_EVERY_TIME";
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());

        let db_res: CoreResult<()> = (|| {
            let tx = conn.transaction()?;
            let group_name = group_repo::resolve_canonical(&tx, &input.group_name)?;
            let row = HostRowWrite {
                id: &host_id,
                alias: input.alias.trim(),
                host: input.host.trim(),
                port: input.port,
                username: input.username.trim(),
                group_name: &group_name,
                tags_json: &tags_json,
                auth_method: &input.auth_method,
                ssh_key_id: resolved_key_id.as_deref(),
                private_key_path: resolved_key_path.as_deref(),
                password_mode: &password_mode,
                secret_ref_id: secret_ref_id.as_deref(),
            };

            if is_update {
                host_repo::update_profile(&tx, &row)?;
                if let Some(mut opts) = input.options {
                    if disallow_auto_reconnect {
                        opts.auto_reconnect = Some(false);
                    }
                    ssh_options_repo::update(&tx, &host_id, opts)?;
                } else if disallow_auto_reconnect {
                    ssh_options_repo::set_auto_reconnect(&tx, &host_id, false)?;
                }
            } else {
                host_repo::insert_profile(&tx, &row)?;
                let mut opts = input.options.unwrap_or_default();
                if disallow_auto_reconnect {
                    opts.auto_reconnect = Some(false);
                }
                ssh_options_repo::insert(&tx, &host_id, opts)?;
            }

            if let Some(ref rules) = input.port_forwards {
                port_forward_repo::replace_for_host(&tx, &host_id, rules)?;
            }
            tx.commit()?;
            Ok(())
        })();
        self.apply_vault_after_db(db_res, pending_vault)?;

        host_repo::get_detail(&conn, &host_id)
    }

    pub fn duplicate(
        &self,
        host_id: &str,
        new_alias: &str,
        new_host: &str,
    ) -> CoreResult<HostFullConfigDto> {
        let mut conn = self.db.lock_conn()?;
        let source = host_repo::get_detail(&conn, host_id)?;

        let final_alias = if new_alias.trim().is_empty() {
            format!("{} (Copy)", source.alias)
        } else {
            new_alias.trim().to_string()
        };
        let final_host = if new_host.trim().is_empty() {
            source.host.clone()
        } else {
            new_host.trim().to_string()
        };
        validate_host_fields(
            &final_alias,
            &final_host,
            source.port,
            &source.username,
            &source.auth_method,
        )?;

        let new_id = Uuid::new_v4().to_string();
        let tags_json = serde_json::to_string(&source.tags).unwrap_or_else(|_| "[]".to_string());
        let duplicate_key_path = if source.auth_method == "SSH_KEY" && source.ssh_key_id.is_none() {
            source.private_key_path.clone()
        } else {
            None
        };
        let pw_mode = if source.auth_method == "PASSWORD" {
            if source.password_mode == "NONE" {
                "NONE"
            } else {
                "PROMPT_EVERY_TIME"
            }
        } else {
            "NONE"
        };

        let tx = conn.transaction()?;
        let row = HostRowWrite {
            id: &new_id,
            alias: &final_alias,
            host: &final_host,
            port: source.port,
            username: &source.username,
            group_name: &source.group_name,
            tags_json: &tags_json,
            auth_method: &source.auth_method,
            ssh_key_id: source.ssh_key_id.as_deref(),
            private_key_path: duplicate_key_path.as_deref(),
            password_mode: pw_mode,
            secret_ref_id: None,
        };
        host_repo::insert_profile(&tx, &row)?;
        let mut cloned_opts = source.options.clone();
        if source.auth_method == "PASSWORD" && pw_mode == "PROMPT_EVERY_TIME" {
            cloned_opts.auto_reconnect = false;
        }
        ssh_options_repo::save(&tx, &new_id, &cloned_opts)?;

        if !source.port_forwards.is_empty() {
            let cloned_forwards: Vec<SavePortForwardDto> = source
                .port_forwards
                .iter()
                .map(|pf| SavePortForwardDto {
                    id: None,
                    label: pf.label.clone(),
                    forward_type: pf.forward_type.clone(),
                    bind_address: pf.bind_address.clone(),
                    bind_port: pf.bind_port,
                    target_host: pf.target_host.clone(),
                    target_port: pf.target_port,
                    is_enabled: pf.is_enabled,
                })
                .collect();
            port_forward_repo::replace_for_host(&tx, &new_id, &cloned_forwards)?;
        }
        tx.commit()?;

        host_repo::get_detail(&conn, &new_id)
    }

    pub fn delete(&self, host_id: &str) -> CoreResult<DeleteResultDto> {
        let conn = self.db.lock_conn()?;
        let secret_ref = host_repo::find_secret_ref(&conn, host_id)?;
        let affected = host_repo::delete(&conn, host_id)?;
        if let Some(Some(ref_id)) = secret_ref {
            let _ = self.vault.delete_secret(&ref_id);
        }
        Ok(DeleteResultDto {
            deleted: affected > 0,
        })
    }

    pub fn touch_last_connected(&self, host_id: &str) -> CoreResult<()> {
        let conn = self.db.lock_conn()?;
        host_repo::touch_last_connected(&conn, host_id)
    }

    pub fn list_groups(&self) -> CoreResult<Vec<String>> {
        let conn = self.db.lock_conn()?;
        group_repo::list(&conn)
    }

    pub fn create_group(&self, name: &str) -> CoreResult<String> {
        let conn = self.db.lock_conn()?;
        group_repo::create(&conn, name)
    }

    pub fn delete_group(&self, name: &str) -> CoreResult<DeleteResultDto> {
        let mut conn = self.db.lock_conn()?;
        group_repo::delete(&mut conn, name)
    }

    pub fn reorder_groups(&self, group_names: Vec<String>) -> CoreResult<Vec<String>> {
        let mut conn = self.db.lock_conn()?;
        group_repo::reorder(&mut conn, &group_names)
    }

    pub fn move_group(&self, host_id: &str, group_name: &str) -> CoreResult<String> {
        let mut conn = self.db.lock_conn()?;
        if !host_repo::exists(&conn, host_id)? {
            return Err(CoreError::NotFound(format!(
                "Host profile not found: {host_id}"
            )));
        }
        let tx = conn.transaction()?;
        let canonical = group_repo::resolve_canonical(&tx, group_name)?;
        host_repo::update_group(&tx, host_id, &canonical)?;
        tx.commit()?;
        Ok(canonical)
    }

    pub fn list_port_forwards(&self, host_id: &str) -> CoreResult<Vec<PortForwardRuleDto>> {
        let conn = self.db.lock_conn()?;
        port_forward_repo::list_by_host(&conn, host_id)
    }

    pub fn list_all_port_forwards_with_host(
        &self,
    ) -> CoreResult<Vec<(String, String, PortForwardRuleDto)>> {
        let conn = self.db.lock_conn()?;
        port_forward_repo::list_all_with_host(&conn)
    }

    pub fn upsert_port_forward(
        &self,
        req: UpsertPortForwardRequestDto,
    ) -> CoreResult<PortForwardRuleDto> {
        let conn = self.db.lock_conn()?;
        port_forward_repo::upsert(&conn, req)
    }

    pub fn toggle_port_forward(
        &self,
        rule_id: &str,
        is_enabled: bool,
    ) -> CoreResult<PortForwardToggleResultDto> {
        let conn = self.db.lock_conn()?;
        port_forward_repo::toggle(&conn, rule_id, is_enabled)
    }

    pub fn delete_port_forward(&self, rule_id: &str) -> CoreResult<DeleteResultDto> {
        let conn = self.db.lock_conn()?;
        port_forward_repo::delete(&conn, rule_id)
    }

    pub fn get_secret(&self, host_id: &str) -> CoreResult<Option<Zeroizing<String>>> {
        let conn = self.db.lock_conn()?;
        if let Some(Some(ref_id)) = host_repo::find_secret_ref(&conn, host_id)? {
            return self.vault.get_secret(&ref_id);
        }
        Ok(None)
    }

    pub fn save_secret(
        &self,
        host_id: &str,
        secret: &str,
        auto_reconnect: Option<bool>,
    ) -> CoreResult<()> {
        let ref_id = SecretVault::host_password_ref(host_id);
        self.vault.store_secret(&ref_id, secret)?;
        let conn = self.db.lock_conn()?;
        host_repo::set_saved_secret(&conn, host_id, &ref_id)?;
        if let Some(ar) = auto_reconnect {
            ssh_options_repo::set_auto_reconnect(&conn, host_id, ar)?;
        }
        Ok(())
    }

    fn apply_vault_after_db(&self, db_res: CoreResult<()>, op: PendingVaultOp) -> CoreResult<()> {
        db_res?;
        match op {
            PendingVaultOp::None => Ok(()),
            PendingVaultOp::Store { ref_id, secret } => self.vault.store_secret(&ref_id, &secret),
            PendingVaultOp::Delete(old_ref) => {
                let _ = self.vault.delete_secret(&old_ref);
                Ok(())
            }
        }
    }
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
