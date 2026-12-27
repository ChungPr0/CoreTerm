use std::fs;
use std::path::{Path, PathBuf};

use tempfile::tempdir;

use super::*;
use crate::core::defaults::MAX_KEY_NAME_LEN;
use crate::infra::db::{key_repo, SqliteDb};
use crate::infra::security::SecretVault;
use crate::ipc::dto::{GenerateSshKeyRequestDto, ImportSshKeyRequestDto};

fn setup_key_service(dir: &Path) -> KeyService {
    let db = SqliteDb::init(dir).expect("init database");
    let vault = SecretVault::new_in_memory();
    KeyService::new(db, vault, dir).expect("init key service")
}

#[test]
fn deletes_managed_key_inside_keys_dir_and_rejects_outside_files() {
    let tmp = tempdir().expect("tempdir");
    let svc = setup_key_service(tmp.path());

    let created = svc
        .generate(GenerateSshKeyRequestDto {
            name: "managed-ed25519".to_string(),
            key_type: "ED25519".to_string(),
            comment: Some("test@coreterm".to_string()),
            passphrase: Some("pass123".to_string()),
            set_default: false,
        })
        .expect("generate key");

    let priv_path = PathBuf::from(&created.private_key_path);
    let pub_path = PathBuf::from(format!("{}.pub", created.private_key_path));
    assert!(priv_path.is_file());
    assert!(pub_path.is_file());
    assert!(svc.is_direct_managed_key_file(&priv_path));
    assert!(svc.is_direct_managed_key_file(&pub_path));

    let db_file = tmp.path().join("data").join("app.db");
    assert!(!svc.is_direct_managed_key_file(&db_file));
    let nested_dir = svc.keys_dir.join("nested");
    fs::create_dir_all(&nested_dir).unwrap();
    let nested_file = nested_dir.join("sub.key");
    fs::write(&nested_file, b"sub").unwrap();
    assert!(!svc.is_direct_managed_key_file(&nested_file));

    let res = svc.delete(&created.id, true).expect("delete managed key");
    assert!(res.deleted);
    assert!(!priv_path.exists());
    assert!(!pub_path.exists());

    #[cfg(windows)]
    let protected_target = std::env::var("WINDIR")
        .map(|w| PathBuf::from(w).join("win.ini"))
        .unwrap_or_else(|_| PathBuf::from(r"C:\Windows\win.ini"));
    #[cfg(not(windows))]
    let protected_target = PathBuf::from("/etc/hosts");

    if protected_target.is_file() {
        let mut conn = svc.db.lock_conn().expect("lock db");
        let protected_str = protected_target.to_string_lossy().into_owned();
        key_repo::insert(
            &mut conn,
            &key_repo::NewKeyRecord {
                id: "protected-key-ref",
                name: "protected-ref",
                key_type: "IMPORTED",
                private_key_path: &protected_str,
                public_key_content: None,
                fingerprint: "SHA256:protected-test",
                has_passphrase: false,
                secret_ref_id: None,
                set_default: false,
            },
        )
        .expect("insert protected key ref");
        drop(conn);

        assert!(svc.delete("protected-key-ref", true).is_err());
        assert!(protected_target.is_file());
    }
}

#[test]
fn ed25519_key_generation_and_single_default_key_constraint() {
    let dir = tempdir().expect("create temp dir");
    let keys = setup_key_service(dir.path());

    let key1 = keys
        .generate(GenerateSshKeyRequestDto {
            name: "Primary Ed25519".to_string(),
            key_type: "ED25519".to_string(),
            comment: Some("admin@host".to_string()),
            passphrase: Some("s3cr3t-passphrase".to_string()),
            set_default: true,
        })
        .expect("generate first ed25519 key");

    assert_eq!(key1.key_type, "ED25519");
    assert!(key1.is_default);
    assert!(key1.has_passphrase);
    assert!(key1.has_saved_passphrase);
    assert!(key1.file_exists);
    assert!(key1
        .public_key_content
        .as_deref()
        .unwrap_or("")
        .starts_with("ssh-ed25519 "));
    assert!(key1.fingerprint.starts_with("SHA256:"));

    let stored_pw = keys
        .get_secret(&key1.id)
        .expect("read key secret")
        .expect("secret exists");
    assert_eq!(stored_pw.as_str(), "s3cr3t-passphrase");

    let key2 = keys
        .generate(GenerateSshKeyRequestDto {
            name: "Secondary Ed25519".to_string(),
            key_type: "ED25519".to_string(),
            comment: None,
            passphrase: None,
            set_default: true,
        })
        .expect("generate second ed25519 key as default");

    assert!(key2.is_default);
    assert_eq!(keys.get_default().unwrap().unwrap().id, key2.id);
    assert_eq!(
        keys.list().unwrap().iter().filter(|k| k.is_default).count(),
        1
    );

    keys.set_default(Some(key1.id.clone()))
        .expect("switch default back to key1");
    assert_eq!(keys.get_default().unwrap().unwrap().id, key1.id);
}

#[test]
fn vault_key_name_limits_and_duplicate_import_checks() {
    let dir = tempdir().expect("create temp dir");
    let keys = setup_key_service(dir.path());

    let too_long = "k".repeat(MAX_KEY_NAME_LEN + 1);
    assert!(keys
        .generate(GenerateSshKeyRequestDto {
            name: too_long.clone(),
            key_type: "ED25519".to_string(),
            comment: None,
            passphrase: None,
            set_default: false,
        })
        .is_err());

    let generated = keys
        .generate(GenerateSshKeyRequestDto {
            name: "Primary Key".to_string(),
            key_type: "ED25519".to_string(),
            comment: None,
            passphrase: None,
            set_default: true,
        })
        .expect("generate primary key");

    assert!(keys
        .generate(GenerateSshKeyRequestDto {
            name: "  primary key ".to_string(),
            key_type: "ED25519".to_string(),
            comment: None,
            passphrase: None,
            set_default: false,
        })
        .is_err());

    keys.delete(&generated.id, false)
        .expect("delete metadata only");
    assert!(Path::new(&generated.private_key_path).exists());

    assert!(keys
        .import(ImportSshKeyRequestDto {
            name: too_long,
            source_path: generated.private_key_path.clone(),
            copy_to_managed_dir: false,
            passphrase: None,
            set_default: false,
        })
        .is_err());

    let reimported = keys
        .import(ImportSshKeyRequestDto {
            name: "Reimported Key".to_string(),
            source_path: generated.private_key_path,
            copy_to_managed_dir: false,
            passphrase: None,
            set_default: true,
        })
        .expect("re-import existing file once");

    assert!(keys
        .import(ImportSshKeyRequestDto {
            name: "Another Name".to_string(),
            source_path: reimported.private_key_path.clone(),
            copy_to_managed_dir: false,
            passphrase: None,
            set_default: false,
        })
        .is_err());

    let copied_elsewhere = dir.path().join("external_copy_key");
    fs::copy(&reimported.private_key_path, &copied_elsewhere).expect("copy key externally");
    assert!(keys
        .import(ImportSshKeyRequestDto {
            name: "Duplicate Fingerprint".to_string(),
            source_path: copied_elsewhere.to_string_lossy().to_string(),
            copy_to_managed_dir: true,
            passphrase: None,
            set_default: false,
        })
        .is_err());

    assert_eq!(keys.list().unwrap().len(), 1);
    let imported_files = fs::read_dir(dir.path().join("keys"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_string_lossy().ends_with(".imported_key"))
        .count();
    assert_eq!(imported_files, 0);
}
