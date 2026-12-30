use std::fs;
use std::path::Path;

use tempfile::tempdir;

use super::*;
use crate::infra::db::SqliteDb;
use crate::infra::security::SecretVault;
use crate::ipc::dto::{
    CreateHostRequestDto, GenerateSshKeyRequestDto, SavePortForwardDto, UpdateHostRequestDto,
    UpdateSshOptionsFieldsDto, UpsertPortForwardRequestDto,
};
use crate::keys::KeyService;

fn setup_services(dir: &Path) -> (SqliteDb, HostService, KeyService) {
    let db = SqliteDb::init(dir).expect("init database");
    let vault = SecretVault::new_in_memory();
    let hosts = HostService::new(db.clone(), vault.clone());
    let keys = KeyService::new(db.clone(), vault, dir).expect("init key service");
    (db, hosts, keys)
}

#[test]
fn failed_update_preserves_saved_vault_password() {
    let svc = HostService::new(
        SqliteDb::init_in_memory().expect("in-memory db"),
        SecretVault::new_in_memory(),
    );
    let created = svc
        .create(CreateHostRequestDto {
            alias: "prod".into(),
            host: "10.0.0.1".into(),
            port: 22,
            username: "root".into(),
            group_name: "Default".into(),
            tags: vec![],
            auth_method: "PASSWORD".into(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".into()),
            password: Some("super-secret".into()),
            options: None,
            port_forwards: None,
        })
        .expect("create host");

    let ref_id = SecretVault::host_password_ref(&created.id);
    assert_eq!(
        svc.vault
            .get_secret(&ref_id)
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("super-secret")
    );

    let err = svc.update(UpdateHostRequestDto {
        id: created.id.clone(),
        alias: "prod".into(),
        host: "10.0.0.1".into(),
        port: 22,
        username: "root".into(),
        group_name: "Default".into(),
        tags: vec![],
        auth_method: "PASSWORD".into(),
        ssh_key_id: None,
        private_key_path: None,
        password_mode: Some("PROMPT_EVERY_TIME".into()),
        password: None,
        options: None,
        port_forwards: Some(vec![SavePortForwardDto {
            id: None,
            label: "bad".into(),
            forward_type: "LOCAL".into(),
            bind_address: "127.0.0.1".into(),
            bind_port: 0,
            target_host: Some("localhost".into()),
            target_port: Some(80),
            is_enabled: true,
        }]),
    });
    assert!(err.is_err());
    assert_eq!(
        svc.vault
            .get_secret(&ref_id)
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("super-secret")
    );

    svc.update(UpdateHostRequestDto {
        id: created.id,
        alias: "prod".into(),
        host: "10.0.0.1".into(),
        port: 22,
        username: "root".into(),
        group_name: "Default".into(),
        tags: vec![],
        auth_method: "PASSWORD".into(),
        ssh_key_id: None,
        private_key_path: None,
        password_mode: Some("PROMPT_EVERY_TIME".into()),
        password: None,
        options: None,
        port_forwards: None,
    })
    .expect("valid update");
    assert!(svc.vault.get_secret(&ref_id).unwrap().is_none());
}

#[test]
fn host_profiles_crud_and_cascade() {
    let dir = tempdir().expect("create temp dir");
    let (_, hosts, keys) = setup_services(dir.path());

    let created_pw = hosts
        .create(CreateHostRequestDto {
            alias: "Prod API Server".to_string(),
            host: "192.168.1.100".to_string(),
            port: 2222,
            username: "ubuntu".to_string(),
            group_name: "Production".to_string(),
            tags: vec!["api".to_string(), "web".to_string()],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: Some("my-server-pw".to_string()),
            options: None,
            port_forwards: None,
        })
        .expect("create PASSWORD host");

    assert_eq!(created_pw.alias, "Prod API Server");
    assert_eq!(created_pw.password_mode, "SAVED");
    assert!(created_pw.has_saved_password);

    let saved_pw = hosts
        .get_secret(&created_pw.id)
        .expect("get host secret")
        .expect("host secret exists");
    assert_eq!(saved_pw.as_str(), "my-server-pw");

    let dummy_key_path = dir.path().join("id_ed25519_test");
    fs::write(&dummy_key_path, "DUMMY PRIVATE KEY CONTENT").unwrap();

    let created_key = hosts
        .create(CreateHostRequestDto {
            alias: "Staging DB".to_string(),
            host: "10.0.0.50".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Staging".to_string(),
            tags: vec!["db".to_string()],
            auth_method: "SSH_KEY".to_string(),
            ssh_key_id: None,
            private_key_path: Some(dummy_key_path.to_string_lossy().to_string()),
            password_mode: None,
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("create SSH_KEY host");

    assert_eq!(created_key.auth_method, "SSH_KEY");
    assert!(created_key.ssh_key_id.is_none());
    assert_eq!(
        created_key.private_key_path.as_deref(),
        Some(dummy_key_path.to_string_lossy().as_ref())
    );
    assert!(keys.list().expect("list keys").is_empty());
    assert_eq!(hosts.list(None, None, None).unwrap().len(), 2);

    let updated = hosts
        .update(UpdateHostRequestDto {
            id: created_pw.id.clone(),
            alias: "Prod API Server v2".to_string(),
            host: "192.168.1.101".to_string(),
            port: 2200,
            username: "admin".to_string(),
            group_name: "Production".to_string(),
            tags: vec!["api".to_string()],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("update host");
    assert_eq!(updated.alias, "Prod API Server v2");
    assert!(!updated.has_saved_password);

    let duplicated = hosts
        .duplicate(&created_pw.id, "Prod API Replica", "192.168.1.102")
        .expect("duplicate host");
    assert_ne!(duplicated.id, created_pw.id);

    let del_res = hosts.delete(&created_pw.id).expect("delete host");
    assert!(del_res.deleted);
    assert!(hosts.get_detail(&created_pw.id).is_err());
}

#[test]
fn private_host_key_stays_isolated_from_vault() {
    let dir = tempdir().expect("create temp dir");
    let (_, hosts, keys) = setup_services(dir.path());

    let private_a = dir.path().join("private_host_a");
    let private_b = dir.path().join("private_host_b");
    fs::write(&private_a, "PRIVATE KEY A").unwrap();
    fs::write(&private_b, "PRIVATE KEY B").unwrap();
    let private_a_str = private_a.to_string_lossy().to_string();
    let private_b_str = private_b.to_string_lossy().to_string();

    let created = hosts
        .create(CreateHostRequestDto {
            alias: "Private Node".to_string(),
            host: "10.10.0.5".to_string(),
            port: 22,
            username: "ubuntu".to_string(),
            group_name: "Private".to_string(),
            tags: vec![],
            auth_method: "SSH_KEY".to_string(),
            ssh_key_id: None,
            private_key_path: Some(format!("\"{private_a_str}\"")),
            password_mode: None,
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("create host with private key");

    assert!(created.ssh_key_id.is_none());
    assert_eq!(
        created.private_key_path.as_deref(),
        Some(private_a_str.as_str())
    );
    assert!(keys.list().unwrap().is_empty());

    let summary_list = hosts.list(None, None, None).expect("list host");
    assert_eq!(summary_list.len(), 1);
    assert!(summary_list[0].ssh_key_id.is_none());
    assert!(summary_list[0].ssh_key_name.is_none());
    assert_eq!(
        summary_list[0].private_key_path.as_deref(),
        Some(private_a_str.as_str())
    );

    let duplicated = hosts
        .duplicate(&created.id, "Private Node Copy", "10.10.0.6")
        .expect("duplicate private-key host");
    assert!(duplicated.ssh_key_id.is_none());
    assert_eq!(
        duplicated.private_key_path.as_deref(),
        Some(private_a_str.as_str())
    );
    assert!(keys.list().unwrap().is_empty());

    let vault_key = keys
        .generate(GenerateSshKeyRequestDto {
            name: "Shared Vault Key".to_string(),
            key_type: "ED25519".to_string(),
            comment: None,
            passphrase: None,
            set_default: false,
        })
        .expect("generate Vault key");

    let linked = hosts
        .update(UpdateHostRequestDto {
            id: created.id.clone(),
            alias: "Private Node".to_string(),
            host: "10.10.0.5".to_string(),
            port: 22,
            username: "ubuntu".to_string(),
            group_name: "Private".to_string(),
            tags: vec![],
            auth_method: "SSH_KEY".to_string(),
            ssh_key_id: Some(vault_key.id.clone()),
            private_key_path: None,
            password_mode: None,
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("bind Vault key");
    assert_eq!(linked.ssh_key_id.as_deref(), Some(vault_key.id.as_str()));
    assert_eq!(
        linked.private_key_path.as_deref(),
        Some(vault_key.private_key_path.as_str())
    );

    let relinked_private = hosts
        .update(UpdateHostRequestDto {
            id: created.id.clone(),
            alias: "Private Node".to_string(),
            host: "10.10.0.5".to_string(),
            port: 22,
            username: "ubuntu".to_string(),
            group_name: "Private".to_string(),
            tags: vec![],
            auth_method: "SSH_KEY".to_string(),
            ssh_key_id: None,
            private_key_path: Some(private_b_str.clone()),
            password_mode: None,
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("switch back to private key");
    assert!(relinked_private.ssh_key_id.is_none());
    assert_eq!(
        relinked_private.private_key_path.as_deref(),
        Some(private_b_str.as_str())
    );
    assert_eq!(keys.list().unwrap().len(), 1);

    let pw_mode = hosts
        .update(UpdateHostRequestDto {
            id: created.id,
            alias: "Private Node".to_string(),
            host: "10.10.0.5".to_string(),
            port: 22,
            username: "ubuntu".to_string(),
            group_name: "Private".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("switch to PASSWORD");
    assert!(pw_mode.ssh_key_id.is_none());
    assert!(pw_mode.private_key_path.is_none());
}

#[test]
fn group_crud_and_move_profile_work_reliably() {
    let temp = tempdir().unwrap();
    let (_, hosts, _) = setup_services(temp.path());

    let created = hosts
        .create(CreateHostRequestDto {
            alias: "Chung".to_string(),
            host: "103.118.29.51".to_string(),
            port: 1174,
            username: "chung".to_string(),
            group_name: "Workstations".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("create host in custom group");

    assert_eq!(created.group_name, "Workstations");
    assert!(hosts
        .list_groups()
        .unwrap()
        .contains(&"Workstations".to_string()));

    assert!(hosts.create_group("   ").is_err());
    assert!(hosts.create_group(&"g".repeat(65)).is_err());
    assert!(hosts.create_group("bad\nname").is_err());
    assert!(hosts.create_group("workstations").is_err());

    let singapore = hosts.create_group("  Singapore  ").expect("create group");
    assert_eq!(singapore, "Singapore");
    assert_eq!(
        hosts.list_groups().unwrap(),
        vec!["Singapore", "Workstations"]
    );

    let moved = hosts
        .move_group(&created.id, "singapore")
        .expect("move into Singapore");
    assert_eq!(moved, "Singapore");
    assert_eq!(
        hosts.get_detail(&created.id).unwrap().group_name,
        "Singapore"
    );

    assert!(hosts.delete_group("Default").is_err());
    let deleted = hosts.delete_group("Singapore").expect("delete group");
    assert!(deleted.deleted);
    assert_eq!(
        hosts.get_detail(&created.id).unwrap().group_name,
        "Default"
    );

    hosts.create_group("Alpha").expect("create Alpha");
    assert_eq!(
        hosts.list_groups().unwrap(),
        vec!["Default", "Alpha", "Workstations"]
    );

    let reordered = hosts
        .reorder_groups(vec![
            "Workstations".to_string(),
            "Default".to_string(),
            "Alpha".to_string(),
        ])
        .expect("reorder groups");
    assert_eq!(reordered, vec!["Workstations", "Default", "Alpha"]);

    hosts.create_group("Beta").expect("create Beta");
    drop(hosts);
    let (_, hosts_reopened, _) = setup_services(temp.path());
    assert_eq!(
        hosts_reopened.list_groups().unwrap(),
        vec!["Workstations", "Default", "Alpha", "Beta"]
    );
}

#[test]
fn atomic_host_and_port_forwards_save_and_join_query() {
    let temp = tempdir().unwrap();
    let (_, hosts, _) = setup_services(temp.path());

    let created = hosts
        .create(CreateHostRequestDto {
            alias: "Tunnel Host".to_string(),
            host: "10.0.0.10".to_string(),
            port: 22,
            username: "ops".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: Some(vec![
                SavePortForwardDto {
                    id: None,
                    label: "Postgres".to_string(),
                    forward_type: "LOCAL".to_string(),
                    bind_address: "127.0.0.1".to_string(),
                    bind_port: 5432,
                    target_host: Some("127.0.0.1".to_string()),
                    target_port: Some(5432),
                    is_enabled: true,
                },
                SavePortForwardDto {
                    id: None,
                    label: "SOCKS".to_string(),
                    forward_type: "DYNAMIC".to_string(),
                    bind_address: "127.0.0.1".to_string(),
                    bind_port: 1080,
                    target_host: None,
                    target_port: None,
                    is_enabled: true,
                },
            ]),
        })
        .expect("atomic create host + port forwards");

    assert_eq!(created.port_forwards.len(), 2);
    assert_eq!(hosts.list_all_port_forwards_with_host().unwrap().len(), 2);
    let kept_id = created.port_forwards[0].id.clone();

    let updated = hosts
        .update(UpdateHostRequestDto {
            id: created.id,
            alias: "Tunnel Host".to_string(),
            host: "10.0.0.10".to_string(),
            port: 22,
            username: "ops".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: Some(vec![SavePortForwardDto {
                id: Some(kept_id.clone()),
                label: "Postgres Renamed".to_string(),
                forward_type: "LOCAL".to_string(),
                bind_address: "127.0.0.1".to_string(),
                bind_port: 15432,
                target_host: Some("127.0.0.1".to_string()),
                target_port: Some(5432),
                is_enabled: false,
            }]),
        })
        .expect("atomic update host + sync port forwards");

    assert_eq!(updated.port_forwards.len(), 1);
    assert_eq!(updated.port_forwards[0].id, kept_id);
    assert_eq!(updated.port_forwards[0].label, "Postgres Renamed");
    assert_eq!(updated.port_forwards[0].bind_port, 15432);
    assert!(!updated.port_forwards[0].is_enabled);
}

#[test]
fn upsert_port_forward_validates_bind_address_and_rejects_duplicates() {
    let temp = tempdir().unwrap();
    let (_, hosts, _) = setup_services(temp.path());

    let created = hosts
        .create(CreateHostRequestDto {
            alias: "PF Host".to_string(),
            host: "10.0.0.1".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .unwrap();

    assert!(hosts
        .upsert_port_forward(UpsertPortForwardRequestDto {
            id: None,
            host_id: created.id.clone(),
            label: "Bad Bind".to_string(),
            forward_type: "LOCAL".to_string(),
            bind_address: "-invalid-addr;echo".to_string(),
            bind_port: 8080,
            target_host: Some("localhost".to_string()),
            target_port: Some(80),
            is_enabled: true,
        })
        .is_err());

    let rule1 = hosts
        .upsert_port_forward(UpsertPortForwardRequestDto {
            id: None,
            host_id: created.id.clone(),
            label: "Rule 1".to_string(),
            forward_type: "LOCAL".to_string(),
            bind_address: "127.0.0.1".to_string(),
            bind_port: 8080,
            target_host: Some("localhost".to_string()),
            target_port: Some(80),
            is_enabled: true,
        })
        .expect("upsert rule 1");
    assert_eq!(rule1.bind_port, 8080);

    assert!(hosts
        .upsert_port_forward(UpsertPortForwardRequestDto {
            id: None,
            host_id: created.id.clone(),
            label: "Rule 2 Dup".to_string(),
            forward_type: "DYNAMIC".to_string(),
            bind_address: "localhost".to_string(),
            bind_port: 8080,
            target_host: None,
            target_port: None,
            is_enabled: true,
        })
        .is_err());

    let disabled_dup = hosts
        .upsert_port_forward(UpsertPortForwardRequestDto {
            id: None,
            host_id: created.id,
            label: "Rule 2 Disabled".to_string(),
            forward_type: "DYNAMIC".to_string(),
            bind_address: "localhost".to_string(),
            bind_port: 8080,
            target_host: None,
            target_port: None,
            is_enabled: false,
        })
        .expect("upsert disabled duplicate");
    assert!(!disabled_dup.is_enabled);
}

#[test]
fn auto_reconnect_and_saved_password_invariants() {
    let temp = tempdir().unwrap();
    let (_, hosts, _) = setup_services(temp.path());

    let host_prompt = hosts
        .create(CreateHostRequestDto {
            alias: "Prompt Host".to_string(),
            host: "10.0.0.1".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: Some(UpdateSshOptionsFieldsDto {
                auto_reconnect: Some(true),
                ..Default::default()
            }),
            port_forwards: None,
        })
        .expect("create host");
    assert!(!host_prompt.options.auto_reconnect);

    assert!(hosts
        .create(CreateHostRequestDto {
            alias: "Saved Empty".to_string(),
            host: "10.0.0.1".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .is_err());

    let host_saved = hosts
        .create(CreateHostRequestDto {
            alias: "Saved Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: Some("secret123".to_string()),
            options: Some(UpdateSshOptionsFieldsDto {
                auto_reconnect: Some(true),
                ..Default::default()
            }),
            port_forwards: None,
        })
        .expect("create saved host");
    assert!(host_saved.options.auto_reconnect);
    assert!(host_saved.has_saved_password);

    let updated_kept = hosts
        .update(UpdateHostRequestDto {
            id: host_saved.id.clone(),
            alias: "Saved Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .expect("keep saved password");
    assert!(updated_kept.has_saved_password);

    let updated_prompt = hosts
        .update(UpdateHostRequestDto {
            id: host_saved.id.clone(),
            alias: "Saved Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("PROMPT_EVERY_TIME".to_string()),
            password: None,
            options: Some(UpdateSshOptionsFieldsDto {
                auto_reconnect: Some(true),
                ..Default::default()
            }),
            port_forwards: None,
        })
        .expect("switch to prompt");
    assert!(!updated_prompt.options.auto_reconnect);
    assert!(!updated_prompt.has_saved_password);

    assert!(hosts
        .update(UpdateHostRequestDto {
            id: host_saved.id.clone(),
            alias: "Saved Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: None,
            options: None,
            port_forwards: None,
        })
        .is_err());

    let resaved = hosts
        .update(UpdateHostRequestDto {
            id: host_saved.id,
            alias: "Saved Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("SAVED".to_string()),
            password: Some("new-pass-456".to_string()),
            options: None,
            port_forwards: None,
        })
        .expect("resave with new password");
    assert!(resaved.has_saved_password);

    let switched_none = hosts
        .update(UpdateHostRequestDto {
            id: resaved.id.clone(),
            alias: "NoPw Host".to_string(),
            host: "10.0.0.2".to_string(),
            port: 22,
            username: "root".to_string(),
            group_name: "Default".to_string(),
            tags: vec![],
            auth_method: "PASSWORD".to_string(),
            ssh_key_id: None,
            private_key_path: None,
            password_mode: Some("NONE".to_string()),
            password: None,
            options: Some(UpdateSshOptionsFieldsDto {
                auto_reconnect: Some(true),
                ..Default::default()
            }),
            port_forwards: None,
        })
        .expect("switch to passwordless NONE");
    assert_eq!(switched_none.password_mode, "NONE");
    assert!(!switched_none.has_saved_password);
    assert!(switched_none.options.auto_reconnect);

    let duplicated = hosts
        .duplicate(&switched_none.id, "NoPw Copy", "10.0.0.3")
        .expect("duplicate passwordless host");
    assert_eq!(duplicated.password_mode, "NONE");
    assert!(duplicated.options.auto_reconnect);
}
